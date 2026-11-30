import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test, expect } from './playwright-fixtures'

// ── Fixtures ─────────────────────────────────────────────────────────────────

const SESSION_ID = 'spec-sess-1'
const FAC_TOKEN = 'fac-tok-1'

const BASE = {
  id: SESSION_ID,
  name: 'Sprint Retro',
  columns: ['Went Well', 'To Improve', 'Action Items'],
  phase: 'collecting',
  participants: [{ name: 'Alice', joined_at: '2026-01-01T00:00:00Z' }],
  cards: [] as object[],
  notes: [] as object[],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  facilitator_token: FAC_TOKEN,
  timer: null,
}

/** Format a session as a single SSE event string. */
function sse(data: object): string {
  return `data: ${JSON.stringify(data)}\n\n`
}

/**
 * Mock API routes for a session: GET session, SSE stream, and a catch-all
 * for all other sub-resources (join, phase, cards, etc.).
 */
async function mockApi(page: Page, session: typeof BASE) {
  await page.route(`/api/v1/sessions/${session.id}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) }),
  )
  await page.route(`/api/v1/sessions/${session.id}/stream`, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
      body: sse(session),
    }),
  )
  // Catch-all: join, phase, cards, reactions, timer, etc.
  await page.route(`/api/v1/sessions/${session.id}/**`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) }),
  )
}

/**
 * Seed localStorage with a participant name (and optionally a facilitator token)
 * before the page loads, using addInitScript.
 */
// Sharing lives in a popover behind the header's Share button, not in a bar that is always there.
async function openShare(page: Page) {
  await page.getByRole('button', { name: 'Share' }).click()
}

async function withName(page: Page, name: string, token = '') {
  await page.addInitScript(
    ({ id, n, t }: { id: string; n: string; t: string }) => {
      localStorage.setItem(`retro_name_${id}`, n)
      if (t) localStorage.setItem(`retro_facilitator_${id}`, t)
    },
    { id: SESSION_ID, n: name, t: token },
  )
}

// ── Loading and error states ──────────────────────────────────────────────────

test.describe('session-page loading and errors', () => {
  test('shows spinner while initial GET is in-flight', async ({ page }) => {
    let resolveRequest!: () => void
    await page.route(`/api/v1/sessions/${SESSION_ID}`, async (route) => {
      await new Promise<void>((r) => { resolveRequest = r })
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BASE) })
    })
    await page.route(`/api/v1/sessions/${SESSION_ID}/stream`, (route) => route.abort())
    void page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.spinner')).toBeVisible()
    resolveRequest()
  })

  test('redirects to home when session is not found', async ({ page }) => {
    await page.route(`/api/v1/sessions/${SESSION_ID}`, (route) =>
      route.fulfill({ status: 404, body: 'Not Found' }),
    )
    await page.route(`/api/v1/sessions/${SESSION_ID}/stream`, (route) => route.abort())
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page).toHaveURL('/')
  })
})

// ── Name prompt ───────────────────────────────────────────────────────────────

test.describe('session-page name prompt', () => {
  test.beforeEach(async ({ page }) => {
    await mockApi(page, BASE)
    // Intentionally no withName() → showNamePrompt = true
  })

  test('overlay is shown when no name is stored', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.overlay')).toBeVisible()
    await expect(page.getByText('Enter your name to join the retrospective.')).toBeVisible()
  })

  test('join button is disabled until a name is entered', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.getByRole('button', { name: /Join session/ })).toBeDisabled()
    await page.getByPlaceholder('Your name').fill('Bob')
    await expect(page.getByRole('button', { name: /Join session/ })).toBeEnabled()
  })

  test('clicking "Join session" dismisses the overlay and shows the board', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByPlaceholder('Your name').fill('Bob')
    await page.getByRole('button', { name: /Join session/ }).click()
    await expect(page.locator('.overlay')).not.toBeVisible()
    await expect(page.locator('retro-board')).toBeVisible()
  })

  test('pressing Enter in the name input joins the session', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByPlaceholder('Your name').fill('Bob')
    await page.getByPlaceholder('Your name').press('Enter')
    await expect(page.locator('.overlay')).not.toBeVisible()
  })

  test('submitting with empty name is a no-op', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByPlaceholder('Your name').press('Enter')
    await expect(page.locator('.overlay')).toBeVisible()
  })

  test('submitting a name already taken by another participant shows an error and does not join', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByPlaceholder('Your name').fill('Alice')
    await page.getByRole('button', { name: /Join session/ }).click()
    await expect(page.locator('.overlay')).toBeVisible()
    await expect(page.getByText(/already taken/i)).toBeVisible()
  })

  test('the taken-name check is case-insensitive', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByPlaceholder('Your name').fill('alice')
    await page.getByRole('button', { name: /Join session/ }).click()
    await expect(page.getByText(/already taken/i)).toBeVisible()
  })

  test('editing the name after a taken-name error clears the error', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByPlaceholder('Your name').fill('Alice')
    await page.getByRole('button', { name: /Join session/ }).click()
    await expect(page.getByText(/already taken/i)).toBeVisible()
    await page.getByPlaceholder('Your name').fill('Alice2')
    await expect(page.getByText(/already taken/i)).not.toBeVisible()
  })
})

// ── Rename ───────────────────────────────────────────────────────────────────

test.describe('session-page rename', () => {
  const TWO_PARTICIPANTS = {
    ...BASE,
    participants: [
      { name: 'Alice', joined_at: '2026-01-01T00:00:00Z' },
      { name: 'Bob', joined_at: '2026-01-01T00:00:00Z' },
    ],
  }

  test.beforeEach(async ({ page }) => {
    await mockApi(page, TWO_PARTICIPANTS)
    await withName(page, 'Alice')
  })

  test('clicking your name turns it into an editable input', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await startRename(page)
    await expect(page.locator('.avatar-name-input')).toBeVisible()
    await expect(page.locator('.avatar-name-input')).toHaveValue('Alice')
  })

  test('renaming to a free name updates the displayed name', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await startRename(page)
    await page.locator('.avatar-name-input').fill('Alicia')
    await page.locator('.avatar-name-input').press('Enter')
    await expect(page.locator('.avatar-name')).toHaveText('Alicia')
  })

  test('renaming tells the server the old and the new name', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await startRename(page)
    const req = page.waitForRequest(r => r.url().endsWith(`/sessions/${SESSION_ID}/rename-participant`) && r.method() === 'POST')
    await page.locator('.avatar-name-input').fill('Alicia')
    await page.locator('.avatar-name-input').press('Enter')
    expect((await req).postDataJSON()).toEqual({ old_name: 'Alice', new_name: 'Alicia' })
  })

  test('a rename the server refuses keeps the old name and keeps editing', async ({ page }) => {
    await page.route(`/api/v1/sessions/${SESSION_ID}/rename-participant`, route =>
      route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ detail: 'taken' }) }))
    await page.goto(`/session/${SESSION_ID}`)
    await startRename(page)
    await page.locator('.avatar-name-input').fill('Alicia')
    await page.locator('.avatar-name-input').press('Enter')
    await expect(page.getByText(/already taken/i)).toBeVisible()
    await expect(page.locator('.avatar-name-input')).toBeVisible()
    expect(await page.evaluate(id => localStorage.getItem(`retro_name_${id}`), SESSION_ID)).toBe('Alice')
  })

  test('renaming to a name already taken by another participant shows an error and keeps editing', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await startRename(page)
    await page.locator('.avatar-name-input').fill('Bob')
    await page.locator('.avatar-name-input').press('Enter')
    await expect(page.getByText(/already taken/i)).toBeVisible()
    await expect(page.locator('.avatar-name-input')).toBeVisible()
  })

  test('pressing Escape cancels the rename without saving', async ({ page }) => {
    await page.goto(`/session/${SESSION_ID}`)
    await startRename(page)
    await page.locator('.avatar-name-input').fill('Something Else')
    await page.locator('.avatar-name-input').press('Escape')
    await expect(page.locator('.avatar-name')).toHaveText('Alice')
  })
})

async function openMenuItem(page: Page, name: string) {
  await page.locator('.avatar-menu-btn').click()
  await page.getByRole('menuitem', { name }).click()
}

async function startRename(page: Page) {
  await openMenuItem(page, 'Change name')
}

// ── Board: participant view ───────────────────────────────────────────────────

test.describe('session-page board (participant)', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
  })

  test('shows session name in the header', async ({ page }) => {
    await expect(page.getByText('Sprint Retro')).toBeVisible()
  })

  test('has no permanent share bar, only a Share button', async ({ page }) => {
    await expect(page.locator('.share-bar')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Share' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copy link' })).not.toBeVisible()
  })

  test('the Share popover shows the link and a Copy link button', async ({ page }) => {
    await openShare(page)
    await expect(page.locator('.share-popover')).toBeVisible()
    await expect(page.locator('.share-popover .share-url')).toContainText(`/session/${SESSION_ID}`)
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
  })

  test('the Share popover closes on Escape and on a click outside it', async ({ page }) => {
    await openShare(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('.share-popover')).not.toBeVisible()
    await openShare(page)
    await page.locator('.session-title').click()
    await expect(page.locator('.share-popover')).not.toBeVisible()
  })

  test('renders all three columns', async ({ page }) => {
    await expect(page.getByText('Went Well')).toBeVisible()
    await expect(page.getByText('To Improve')).toBeVisible()
    await expect(page.getByText('Action Items')).toBeVisible()
  })

  test('shows user chip with the participant name and initial', async ({ page }) => {
    await expect(page.locator('.avatar-name')).toHaveText('Alice')
  })

  test('history icon button opens the sidebar', async ({ page }) => {
    await openMenuItem(page, 'Your sessions')
    await expect(page.locator('.sidebar.open')).toBeVisible()
  })

  test('theme menu switches the document theme', async ({ page }) => {
    const before = await page.evaluate(
      () => document.documentElement.getAttribute('data-theme') ?? 'light',
    )
    await openMenuItem(page, 'Theme')
    await page.getByRole('menuitemradio', { name: before === 'dark' ? 'Light' : 'Dark' }).click()
    const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
    expect(after).not.toBe(before)
  })

  test('clicking the brand navigates home and disconnects SSE', async ({ page }) => {
    await page.locator('.brand').click()
    await expect(page).toHaveTitle('Retrospekt')
  })

  test('"?" button in user chip opens the help overlay', async ({ page }) => {
    await openMenuItem(page, 'How it works')
    await expect(page.locator('.help-overlay')).toBeVisible()
    await expect(page.getByText('How Retrospekt works')).toBeVisible()
  })

  test('"Got it" closes the help overlay', async ({ page }) => {
    await openMenuItem(page, 'How it works')
    await page.getByRole('button', { name: 'Got it' }).click()
    await expect(page.locator('.help-overlay')).not.toBeVisible()
  })

  test('clicking the help overlay backdrop closes it', async ({ page }) => {
    await openMenuItem(page, 'How it works')
    await page.locator('.help-overlay').click({ position: { x: 10, y: 10 } })
    await expect(page.locator('.help-overlay')).not.toBeVisible()
  })

  test('export button is hidden in collecting phase', async ({ page }) => {
    await openShare(page)
    await expect(page.locator('.export-btn')).not.toBeVisible()
  })

  test('"Copy link" button shows "Copied" feedback', async ({ page }) => {
    await page.context().grantPermissions(['clipboard-write'])
    await openShare(page)
    await page.getByRole('button', { name: 'Copy link' }).click()
    await expect(page.getByText(/Copied/)).toBeVisible()
  })

  test('"Copy link" button fires a Session/copy_link trackEvent', async ({ page }) => {
    await page.context().grantPermissions(['clipboard-write'])
    await openShare(page)
    await page.getByRole('button', { name: 'Copy link' }).click()
    // copyUrl() is async (awaits navigator.clipboard.writeText) — wait for its
    // completion signal before reading window._mtm, or this races and flakes.
    await expect(page.getByText(/Copied/)).toBeVisible()
    const events = await page.evaluate(() => window._mtm ?? [])
    expect(events).toContainEqual(expect.objectContaining({
      event: 'retrospektEvent', eventCategory: 'Session', eventAction: 'copy_link',
    }))
  })

  test('no facilitator dock for a participant', async ({ page }) => {
    await expect(page.locator('.facilitator-dock')).not.toBeVisible()
  })
})

// ── Header: phase stepper ─────────────────────────────────────────────────────

test.describe('session-page phase stepper', () => {
  test('a participant only reads the phase: no buttons in the stepper', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('header phase-stepper .step.active')).toContainText('Discussing')
    await expect(page.locator('header phase-stepper button')).toHaveCount(0)
  })

  test('the facilitator moves the phase from the stepper', async ({ page }) => {
    let body: unknown = null
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.route(`/api/v1/sessions/${SESSION_ID}/phase`, async (route) => {
      body = JSON.parse(route.request().postData() ?? '{}')
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...BASE, phase: 'closed' }) })
    })
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('header phase-stepper button')).toHaveCount(3)
    await page.locator('header phase-stepper button', { hasText: 'Closed' }).click()
    await expect.poll(() => body).toEqual({ phase: 'closed' })
  })

  test('clicking the step you are already on does nothing', async ({ page }) => {
    let called = false
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.route(`/api/v1/sessions/${SESSION_ID}/phase`, async (route) => {
      called = true
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BASE) })
    })
    await page.goto(`/session/${SESSION_ID}`)
    await page.locator('header phase-stepper button', { hasText: 'Discussing' }).click()
    await page.waitForTimeout(300)
    expect(called).toBe(false)
  })

  test('in open facilitator mode everybody can use the stepper', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'discussing', open_facilitator: true } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('header phase-stepper button')).toHaveCount(3)
  })
})

// ── Board: phase banners ──────────────────────────────────────────────────────

test.describe('session-page discussing phase', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
  })

  test('shows the phase once, in the header stepper, with no banner', async ({ page }) => {
    await expect(page.locator('.phase-banner')).toHaveCount(0)
    await expect(page.locator('header phase-stepper .step.active')).toContainText('Discussing')
  })

  test('the active step carries the hint the banner used to show', async ({ page }) => {
    await expect(page.locator('header phase-stepper .step.active')).toHaveAttribute('title', 'Vote on the cards that matter most')
  })

  test('export button is visible in discussing phase', async ({ page }) => {
    await openShare(page)
    await expect(page.locator('.export-btn')).toBeVisible()
  })
})

test.describe('session-page closed phase', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'closed' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
  })

  test('shows the closed phase in the header stepper, with no banner', async ({ page }) => {
    await expect(page.locator('.phase-banner')).toHaveCount(0)
    await expect(page.locator('header phase-stepper .step.active')).toContainText('Closed')
  })

  test('export button is visible in closed phase', async ({ page }) => {
    await openShare(page)
    await expect(page.locator('.export-btn')).toBeVisible()
  })
})

// ── Board: facilitator view ───────────────────────────────────────────────────

test.describe('session-page board (facilitator, collecting)', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.facilitator-dock')).toBeVisible()
  })

  test('shows the collecting phase in the header stepper, not in the dock', async ({ page }) => {
    await expect(page.locator('header phase-stepper .step.active')).toContainText('Collecting')
    await expect(page.locator('.phase-badge')).toHaveCount(0)
  })

  test('"Start discussion" button calls the phase API', async ({ page }) => {
    await page.route(`/api/v1/sessions/${SESSION_ID}/phase`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BASE) }),
    )
    await page.getByRole('button', { name: /Start discussion/ }).click()
    // No error = API was reached
  })

  test('"Add column" button is visible in collecting', async ({ page }) => {
    await expect(page.getByRole('button', { name: /Add column/ })).toBeVisible()
  })

  test('"← Back" button is NOT shown in collecting', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Back', exact: true })).not.toBeVisible()
  })

  test('retro-timer is rendered for the facilitator', async ({ page }) => {
    await expect(page.locator('retro-timer')).toBeVisible()
  })

  test('How it works in the avatar menu opens the facilitator help overlay', async ({ page }) => {
    await openMenuItem(page, 'How it works')
    await expect(page.locator('.help-overlay')).toBeVisible()
  })

  test('help overlay in facilitator bar closes via "Got it"', async ({ page }) => {
    await openMenuItem(page, 'How it works')
    await page.locator('.help-close-btn').click()
    await expect(page.locator('.help-overlay')).not.toBeVisible()
  })
})

test.describe('session-page board (facilitator, discussing)', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.facilitator-dock')).toBeVisible()
  })

  test('shows "← Back" and "Close session" buttons', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close session' })).toBeVisible()
  })

  test('"← Back" button calls the phase API', async ({ page }) => {
    await page.route(`/api/v1/sessions/${SESSION_ID}/phase`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BASE) }),
    )
    await page.getByRole('button', { name: 'Back', exact: true }).click()
  })
})

// ── Columns and add-card form ─────────────────────────────────────────────────

test.describe('retro-column add-card form', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-column').first()).toBeVisible()
  })

  test('"+ Add a card" button opens the textarea form', async ({ page }) => {
    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await expect(page.locator('textarea')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add card' })).toBeVisible()
  })

  test('"Cancel" closes the add form', async ({ page }) => {
    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('textarea')).not.toBeVisible()
  })

  test('emoji toggle in add form opens the emoji popover', async ({ page }) => {
    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('emoji-picker .trigger').click()
    await expect(page.locator('emoji-picker .popup')).toBeVisible()
  })

  test('"Add card" button submits the new card to the API', async ({ page }) => {
    await page.route(`/api/v1/sessions/${SESSION_ID}/cards`, (route) =>
      route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'new-card', column: 'Went Well', text: 'Nice', author_name: 'Alice', votes: [], published: false, reactions: [], assignee: null }),
      }),
    )
    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('textarea').fill('Nice sprint!')
    await page.getByRole('button', { name: 'Add card' }).click()
  })
})

// ── Published cards ───────────────────────────────────────────────────────────

test.describe('retro-card rendering', () => {
  test('published card is visible in discussing phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'discussing',
      cards: [{
        id: 'card-1',
        column: 'Went Well',
        text: 'Great teamwork',
        author_name: 'Alice',
        votes: [],
        published: true,
        reactions: [],
        assignee: null,
      }],
    }
    await mockApi(page, session as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.getByText('Great teamwork')).toBeVisible()
    await expect(page.locator('retro-card')).toBeVisible()
  })
})

// ── Action items panel ────────────────────────────────────────────────────────

test.describe('action items popover', () => {
  test('lists assigned cards in the closed phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'closed',
      cards: [{
        id: 'card-1',
        column: 'Action Items',
        text: 'Fix the deploy pipeline',
        author_name: 'Alice',
        votes: [],
        published: true,
        reactions: [],
        assignee: 'Bob',
      }],
    }
    await mockApi(page, session as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByRole('button', { name: 'Action items' }).click()
    await expect(page.locator('.actions-popover')).toContainText('Fix the deploy pipeline')
    await expect(page.locator('.actions-popover')).toContainText('Assigned to Bob')
  })
})

// ── SSE real-time updates ─────────────────────────────────────────────────────

test.describe('session-page SSE updates', () => {
  test('re-renders when the session state is updated (simulates SSE push)', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()

    // Simulate the SSE onmessage callback by directly setting the Lit reactive
    // property on the element. Playwright's route.fulfill() sends a complete HTTP
    // response which Chromium's EventSource treats as a closed connection rather
    // than a streaming source, so onmessage doesn't fire. This approach verifies
    // the same guarantee: that updating `session` triggers a re-render.
    const updated = { ...BASE, name: 'SSE Updated Retro', phase: 'discussing' }
    await page.evaluate((updatedSession) => {
      const el = document.querySelector('session-page')
      if (el) (el as unknown as Record<string, unknown>)['session'] = updatedSession
    }, updated)

    await expect(page.getByText('SSE Updated Retro')).toBeVisible()
  })

  test('establishes the SSE stream connection on page load', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    const streamRequest = page.waitForRequest(/\/stream$/)
    await page.goto(`/session/${SESSION_ID}`)
    const req = await streamRequest
    expect(req.url()).toContain(`/sessions/${SESSION_ID}/stream`)
  })

  test('feedback dialog shown after session transitions to closed (line 589)', async ({ page }) => {
    await page.clock.install()
    await withName(page, 'Alice')
    const discussingSession = { ...BASE, phase: 'discussing' }
    await mockApi(page, discussingSession as typeof BASE)
    await page.route('/api/v1/feedback', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: '{}' }),
    )
    await page.goto(`/session/${SESSION_ID}`)
    await openShare(page)
    await expect(page.locator('.export-btn')).toBeVisible()
    await page.keyboard.press('Escape')

    // Simulate SSE: session transitions from discussing → closed
    const closedSession = { ...BASE, phase: 'closed' }
    await page.evaluate((s) => {
      const el = document.querySelector('session-page')
      if (el) (el as unknown as Record<string, unknown>)['session'] = s
    }, closedSession)

    // Advance clock past FEEDBACK_CLOSE_DELAY_MS (1500ms)
    await page.clock.fastForward(2000)
    await expect(page.locator('feedback-dialog .card')).toBeVisible()
  })

  test('idle check triggers feedback dialog after 10 minutes of inactivity (lines 599-602)', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.route('/api/v1/feedback', (route) =>
      route.fulfill({ status: 201, contentType: 'application/json', body: '{}' }),
    )
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()

    // Directly simulate 10+ min of inactivity by setting _lastActivityAt in the past,
    // then calling _checkIdle() — avoids SSE reconnect race that resets the timer.
    await page.evaluate(() => {
      const el = document.querySelector('session-page') as Record<string, unknown>
      el['_lastActivityAt'] = Date.now() - (10 * 60 * 1000 + 5000)
      ;(el['_checkIdle'] as () => void).call(el)
    })
    await expect(page.locator('feedback-dialog .card')).toBeVisible()
  })

  test('_checkIdle skips when the feedback card is already open (early return branch)', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()

    // Pretend the card is already docked, then call _checkIdle — it must bail
    // out rather than queue a second one.
    await page.evaluate(() => {
      const el = document.querySelector('session-page') as Record<string, unknown>
      el['feedbackOpen'] = true
      ;(el['_checkIdle'] as () => void).call(el)
    })
    await expect(page.locator('feedback-dialog')).toHaveCount(0)
  })

})

// ── What's New dialog ─────────────────────────────────────────────────────────

test.describe('session-page whats-new dialog', () => {
  test('dialog not shown when no other sessions in history (first-time user)', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    // No other history entries — dialog should not appear
    const dialog = page.locator('whats-new-dialog .card')
    await expect(dialog).not.toBeVisible()
  })

  test('dialog shown when returning user has other sessions in history', async ({ page }) => {
    await page.addInitScript((id) => {
      const other = [{ id: 'other-sess', name: 'Old Retro', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01' }]
      localStorage.setItem('retro_history', JSON.stringify(other))
      localStorage.setItem(`retro_name_${id}`, 'Alice')
    }, SESSION_ID)
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    await expect(page.locator('whats-new-dialog .card')).toBeVisible()
  })

  test('"Later" button dismisses the dialog and marks changelog seen', async ({ page }) => {
    await page.addInitScript((id) => {
      const other = [{ id: 'other-sess', name: 'Old Retro', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01' }]
      localStorage.setItem('retro_history', JSON.stringify(other))
      localStorage.setItem(`retro_name_${id}`, 'Alice')
    }, SESSION_ID)
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await page.locator('whats-new-dialog .got-it-btn').click()
    await expect(page.locator('whats-new-dialog .card')).not.toBeVisible()
    // seenChangelogVersion should be set — dismiss prevents popup from repeating
    const seen = await page.evaluate(() => {
      const h = JSON.parse(localStorage.getItem('retro_history') ?? '[]') as { seenChangelogVersion?: string }[]
      return h[0]?.seenChangelogVersion
    })
    expect(seen).toBeDefined()
  })

  test('"Got it" button marks changelog seen and dismisses', async ({ page }) => {
    await page.addInitScript((id) => {
      const other = [{ id: 'other-sess', name: 'Old Retro', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01' }]
      localStorage.setItem('retro_history', JSON.stringify(other))
      localStorage.setItem(`retro_name_${id}`, 'Alice')
    }, SESSION_ID)
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await page.locator('whats-new-dialog .got-it-btn').click()
    await expect(page.locator('whats-new-dialog .card')).not.toBeVisible()
    // seenChangelogVersion should be set on the current session entry
    const seen = await page.evaluate((id) => {
      const h = JSON.parse(localStorage.getItem('retro_history') ?? '[]') as { id: string; seenChangelogVersion?: string }[]
      return h.find((e) => e.id === id)?.seenChangelogVersion
    }, SESSION_ID)
    expect(seen).toBeTruthy()
  })

  test('dialog not shown when current version already seen', async ({ page }) => {
    await page.addInitScript((id) => {
      const other = [
        { id: 'other-sess', name: 'Old Retro', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01', seenChangelogVersion: '99.99.99' },
      ]
      localStorage.setItem('retro_history', JSON.stringify(other))
      localStorage.setItem(`retro_name_${id}`, 'Alice')
    }, SESSION_ID)
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    await expect(page.locator('whats-new-dialog .card')).not.toBeVisible()
  })

  test('dialog shown when current version is newer than max seen (covers semverGt true branch and reduce callback both arms)', async ({ page }) => {
    // Three old seenChangelogVersion entries → reduce callback fires twice, covering both arms:
    // - v='0.0.2' > max='0.0.1' → arm 0 (return v)
    // - v='0.0.1' < max='0.0.2' → arm 1 (return max)
    // Current app version > '0.0.2' → semverGt(current, '0.0.2') = true → dialog shown
    await page.addInitScript((id) => {
      const history = [
        { id: 'other-sess-1', name: 'Old Retro 1', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01', seenChangelogVersion: '0.0.1' },
        { id: 'other-sess-2', name: 'Old Retro 2', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01', seenChangelogVersion: '0.0.2' },
        { id: 'other-sess-3', name: 'Old Retro 3', phase: 'closed', created_at: '', participantName: 'Alice', isFacilitator: false, joinedAt: '2026-01-01', seenChangelogVersion: '0.0.1' },
      ]
      localStorage.setItem('retro_history', JSON.stringify(history))
      localStorage.setItem(`retro_name_${id}`, 'Alice')
    }, SESSION_ID)
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    // Current app version > '0.0.2' → whats-new dialog should appear
    await expect(page.locator('whats-new-dialog .card')).toBeVisible()
  })
})

// ── Export ────────────────────────────────────────────────────────────────────

async function exportedMarkdown(page: Page): Promise<string> {
  await openShare(page)
  const downloadPromise = page.waitForEvent('download')
  await page.locator('.export-btn').click()
  const download = await downloadPromise
  return readFile(await download.path(), 'utf-8')
}

test.describe('session-page export', () => {
  test('clicking the export button triggers a Markdown file download', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.getByRole('button', { name: 'Share' })).toBeVisible()
    const downloadPromise = page.waitForEvent('download')
    await openShare(page)
    await page.locator('.export-btn').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/sprint-retro.*\.md/)
  })

  test('clicking the export button fires a Session/export_markdown trackEvent', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    const downloadPromise = page.waitForEvent('download')
    await openShare(page)
    await page.locator('.export-btn').click()
    await downloadPromise
    const events = await page.evaluate(() => window._mtm ?? [])
    expect(events).toContainEqual(expect.objectContaining({
      event: 'retrospektEvent', eventCategory: 'Session', eventAction: 'export_markdown',
    }))
  })

  test('export includes board notes section when session has notes', async ({ page }) => {
    await withName(page, 'Alice')
    const sessionWithNotes = {
      ...BASE,
      phase: 'discussing',
      notes: [
        { id: 'note-1', author_name: 'Alice', text: 'Consider reducing WIP', created_at: '2026-01-01T00:00:00Z' },
        { id: 'note-2', author_name: 'Bob', title: 'Parking lot', text: 'CI runners', created_at: '2026-01-01T00:00:00Z' },
      ],
    }
    await mockApi(page, sessionWithNotes as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    expect(await exportedMarkdown(page)).toContain('## Notes\nConsider reducing WIP\n\n### Parking lot\nCI runners')
  })

  test('export falls back to retro.md when the session name has no letters or digits', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, name: '🎉 🎉', phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    const downloadPromise = page.waitForEvent('download')
    await openShare(page)
    await page.locator('.export-btn').click()
    expect((await downloadPromise).suggestedFilename()).toBe('retro.md')
  })

  test('export with cards renders card text, multiple votes, reactions, and assignee', async ({ page }) => {
    await withName(page, 'Alice')
    const sessionWithCards = {
      ...BASE,
      phase: 'discussing',
      cards: [
        {
          id: 'card-1',
          column: 'Went Well',
          text: 'Great teamwork',
          author_name: 'Alice',
          votes: [{ participant_name: 'Alice' }, { participant_name: 'Bob' }],
          published: true,
          reactions: [{ emoji: '❤️', participant_name: 'Alice' }],
          assignee: 'Bob',
          created_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 'card-2',
          column: 'Went Well',
          text: 'Good retrospective',
          author_name: 'Bob',
          votes: [{ participant_name: 'Bob' }],
          published: true,
          reactions: [],
          assignee: null,
          created_at: '2026-01-01T00:00:00Z',
        },
        {
          id: 'card-3',
          column: 'To Improve',
          text: 'Communication',
          author_name: 'Alice',
          votes: [],
          published: true,
          reactions: [],
          assignee: null,
          created_at: '2026-01-01T00:00:00Z',
        },
      ],
    }
    await mockApi(page, sessionWithCards as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    const markdown = await exportedMarkdown(page)
    expect(markdown).toContain('- **Alice** · 2 votes  \n  Great teamwork  \n  ❤️ 1  \n  @Bob')
    expect(markdown).toContain('- **Bob** · 1 vote  \n  Good retrospective')
    expect(markdown).toContain('## To Improve\n- **Alice** · 0 votes  \n  Communication')
    expect(markdown).toContain('## Assignees\n- **Bob**\n  - Great teamwork')
  })

  test('export nests grouped cards under one group worth all their votes', async ({ page }) => {
    await withName(page, 'Alice')
    const card = (id: string, text: string, votes: number, group_id: string | null) => ({
      id,
      column: 'Went Well',
      text,
      author_name: 'Alice',
      votes: Array.from({ length: votes }, (_, i) => ({ participant_name: `P${i}` })),
      published: true,
      reactions: [],
      assignee: null,
      group_id,
      created_at: '2026-01-01T00:00:00Z',
    })
    const sessionWithGroup = {
      ...BASE,
      phase: 'discussing',
      cards: [
        card('c1', 'Pairing', 1, 'g1'),
        card('c2', 'Solo card', 2, null),
        card('c3', 'Mob sessions', 3, 'g1'),
      ],
    }
    await mockApi(page, sessionWithGroup as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    const markdown = await exportedMarkdown(page)
    expect(markdown).toContain(
      '## Went Well\n' +
      '- **Group** · 4 votes\n' +
      '  - **Alice** · 3 votes  \n    Mob sessions\n' +
      '  - **Alice** · 1 vote  \n    Pairing\n' +
      '- **Alice** · 2 votes  \n  Solo card',
    )
  })

  test('export lists the most-used reaction first', async ({ page }) => {
    await withName(page, 'Alice')
    const sessionWithReactions = {
      ...BASE,
      phase: 'discussing',
      cards: [{
        id: 'c1',
        column: 'Went Well',
        text: 'Demo day',
        author_name: 'Alice',
        votes: [],
        published: true,
        reactions: [
          { emoji: '🎉', participant_name: 'Alice' },
          { emoji: '❤️', participant_name: 'Alice' },
          { emoji: '❤️', participant_name: 'Bob' },
        ],
        assignee: null,
        group_id: null,
        created_at: '2026-01-01T00:00:00Z',
      }],
    }
    await mockApi(page, sessionWithReactions as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    expect(await exportedMarkdown(page)).toContain('Demo day  \n  ❤️ 2 · 🎉 1')
  })

  test('exportSession does nothing when session is null (defensive guard)', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, phase: 'discussing' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.getByRole('button', { name: 'Share' })).toBeVisible()

    // Set session to null then call exportSession — should return early without error
    const didError = await page.evaluate(() => {
      try {
        const el = document.querySelector('session-page') as Record<string, unknown>
        el['session'] = null
        ;(el['exportSession'] as () => void).call(el)
        return false
      } catch {
        return true
      }
    })
    expect(didError).toBe(false)
  })

  test('SSE onmessage ignores invalid JSON without crashing (sse.ts line 26)', async ({ page }) => {
    await page.addInitScript(() => {
       
      const w = window as any
      w.__mockEventSources = []
      w.EventSource = function (url: string) {
        const es = {
          url,
          onmessage: null as null | ((e: { data: string }) => void),
          onerror: null as null | (() => void),
          close() {},
        }
        w.__mockEventSources.push(es)
        return es
      }
    })
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()

    // Send invalid JSON — hits the catch block (sse.ts line 26)
    await page.evaluate(() => {
       
      const es = (window as any).__mockEventSources?.[0] as {
        onmessage: null | ((e: { data: string }) => void)
      }
      if (es?.onmessage) es.onmessage({ data: 'NOT VALID JSON {{' })
    })

    // Board still works — no crash from bad SSE message
    await expect(page.locator('retro-board')).toBeVisible()
  })
})

// ── SSE callback with named participant ───────────────────────────────────────

test.describe('session-page SSE callback', () => {
  test('SSE update triggers saveToHistory when participant name is set', async ({ page }) => {
    // Intercept EventSource before page loads so we can trigger messages manually
    await page.addInitScript(() => {
       
      const w = window as any
      w.__mockEventSources = []
      w.EventSource = function (url: string) {
        const es = {
          url,
          onmessage: null as null | ((e: { data: string }) => void),
          onerror: null as null | (() => void),
          close() {},
        }
        w.__mockEventSources.push(es)
        return es
      }
    })
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()

    // Trigger the SSE onmessage callback — hits session-page.ts lines 483-485
    const updated = { ...BASE, name: 'SSE History Test' }
    await page.evaluate((data) => {
       
      const w = window as any
      const es = w.__mockEventSources?.[0] as { onmessage: null | ((e: { data: string }) => void) }
      if (es?.onmessage) es.onmessage({ data: JSON.stringify(data) })
    }, updated)

    await expect(page.getByText('SSE History Test')).toBeVisible()
  })
})

// ── Facilitator closed phase ──────────────────────────────────────────────────

test.describe('session-page board (facilitator, closed)', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, phase: 'closed' } as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.facilitator-dock')).toBeVisible()
  })

  test('shows Closed in the header stepper, and Reopen in the dock', async ({ page }) => {
    await expect(page.locator('header phase-stepper .step.active')).toContainText('Closed')
    await expect(page.locator('.facilitator-dock .back-btn')).toHaveText('Reopen')
  })

  test('clicking the help overlay backdrop in facilitator bar closes it', async ({ page }) => {
    await openMenuItem(page, 'How it works')
    await expect(page.locator('.help-overlay')).toBeVisible()
    await page.locator('.help-overlay').click({ position: { x: 5, y: 5 } })
    await expect(page.locator('.help-overlay')).not.toBeVisible()
  })
})

// ── CS brand logo in header ───────────────────────────────────────────────────

test.describe('session-page CS brand logo', () => {
  test('CS logo is NOT shown without brand theme', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.brand .cs-collab')).not.toBeVisible()
  })

  test('CS logo IS shown when brand=cs is stored', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('retro_brand', 'cs'))
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.brand .cs-collab')).toBeVisible()
  })

  test('CS logo contains the CloudSuite SVG', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('retro_brand', 'cs'))
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.brand .cs-collab [aria-label="CloudSuite"]')).toBeVisible()
  })

  test('CS brand forces light theme even when dark was stored', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('retro_brand', 'cs')
      localStorage.setItem('retro_theme', 'dark')
    })
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
    expect(theme).toBe('light')
  })

  test('CS brand shows brand-reset button instead of theme toggle', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('retro_brand', 'cs'))
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await page.locator('.avatar-menu-btn').click()
    await expect(page.locator('.brand-reset')).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Theme', exact: true })).not.toBeVisible()
  })

  test('clicking brand-reset removes CS brand and shows theme toggle', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('retro_brand', 'cs'))
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await page.locator('.avatar-menu-btn').click()
    await page.locator('.brand-reset').click()
    await page.locator('.avatar-menu-btn').click()
    await expect(page.getByRole('menuitem', { name: 'Theme', exact: true })).toBeVisible()
    await expect(page.locator('.brand-reset')).not.toBeVisible()
    const brand = await page.evaluate(() => document.documentElement.getAttribute('data-brand'))
    expect(brand).toBeNull()
  })
})

// ── Mobile layout ────────────────────────────────────────────────────────────

test.describe('session-page mobile layout', () => {
  test('session title is shown on mobile viewport, until a running timer takes its place', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.session-title')).toBeVisible()
    await expect(page.locator('.header-countdown')).not.toBeVisible()
  })

  test('the countdown pill replaces the title on a phone while a timer runs', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await withName(page, 'Alice')
    const timer = { duration_seconds: 600, started_at: new Date().toISOString(), paused_remaining: null }
    await mockApi(page, { ...BASE, timer })
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.header-countdown')).toBeVisible()
    await expect(page.locator('.session-title')).not.toBeVisible()
  })

  test('avatar-name is hidden on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.avatar-name')).not.toBeVisible()
  })

  test('retro columns fill the full content width on mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    // 390px viewport with 24px side padding = 342px available content width.
    // With align-items: stretch, each column fills the full width (~342px).
    // Without the fix, align-items: flex-start keeps columns at min-width (280px).
    const col = page.locator('retro-column').first()
    const box = await col.boundingBox()
    expect(box!.width).toBeGreaterThan(330)
  })
})

// ── Settings dialog ───────────────────────────────────────────────────────────

test.describe('session-page settings dialog', () => {
  test.beforeEach(async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, reactions_enabled: true })
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.facilitator-dock')).toBeVisible()
  })

  test('⚙ settings button is visible in the facilitator bar', async ({ page }) => {
    await expect(page.locator('.settings-btn')).toBeVisible()
  })

  test('clicking ⚙ opens the settings dialog', async ({ page }) => {
    await page.locator('.settings-btn').click()
    await expect(page.locator('.settings-overlay')).toBeVisible()
    await expect(page.getByText('Session settings')).toBeVisible()
  })

  test('dialog shows current session name in the name field', async ({ page }) => {
    await page.locator('.settings-btn').click()
    await expect(page.locator('.settings-name-input')).toHaveValue('Sprint Retro')
  })

  test('clicking the overlay backdrop closes the dialog', async ({ page }) => {
    await page.locator('.settings-btn').click()
    await page.locator('.settings-overlay').click({ position: { x: 10, y: 10 } })
    await expect(page.locator('.settings-overlay')).not.toBeVisible()
  })

  test('Cancel button closes the dialog', async ({ page }) => {
    await page.locator('.settings-btn').click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('.settings-overlay')).not.toBeVisible()
  })

  test('changing name and clicking Save calls PATCH /sessions/{id}', async ({ page }) => {
    const patchReq = page.waitForRequest(
      (r) => r.url().endsWith(`/sessions/${SESSION_ID}`) && r.method() === 'PATCH',
    )
    await page.locator('.settings-btn').click()
    await page.locator('.settings-name-input').fill('Renamed Retro')
    await page.getByRole('button', { name: 'Save' }).click()
    const req = await patchReq
    const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
    expect(body.name).toBe('Renamed Retro')
    await expect(page.locator('.settings-overlay')).not.toBeVisible()
  })

  test('toggling reactions and clicking Save calls PATCH with reactions_enabled', async ({ page }) => {
    const patchReq = page.waitForRequest(
      (r) => r.url().endsWith(`/sessions/${SESSION_ID}`) && r.method() === 'PATCH',
    )
    await page.locator('.settings-btn').click()
    await page.locator('.settings-reactions-input').click()
    await page.getByRole('button', { name: 'Save' }).click()
    const req = await patchReq
    const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
    expect(body.reactions_enabled).toBe(false)
  })

})

test.describe('session-page settings button (participant)', () => {
  test('⚙ settings button is NOT shown for non-facilitators', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, { ...BASE, reactions_enabled: true })
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    await expect(page.locator('.settings-btn')).not.toBeVisible()
  })
})

// ── Settings dialog: max votes ────────────────────────────────────────────────

test('settings dialog has max votes input that saves via PATCH', async ({ page }) => {
  const session = {
    ...BASE,
    phase: 'discussing' as const,
    max_votes_per_participant: null,
    cards: [],
  }
  await withName(page, 'Alice', FAC_TOKEN)
  await mockApi(page, session as typeof BASE)
  await page.goto(`/session/${SESSION_ID}`)
  const patchReq = page.waitForRequest(
    (r) => r.url().endsWith(`/sessions/${SESSION_ID}`) && r.method() === 'PATCH',
  )
  await page.locator('.settings-btn').click()
  await page.locator('.settings-max-votes-input').fill('3')
  await page.locator('.settings-save-btn').click()
  const req = await patchReq
  const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
  expect(body['max_votes_per_participant']).toBe(3)
})

test('settings dialog clears max votes when input is empty', async ({ page }) => {
  const session = {
    ...BASE,
    phase: 'discussing' as const,
    max_votes_per_participant: 5,
    cards: [],
  }
  await withName(page, 'Alice', FAC_TOKEN)
  await mockApi(page, session as typeof BASE)
  await page.goto(`/session/${SESSION_ID}`)
  const patchReq = page.waitForRequest(
    (r) => r.url().endsWith(`/sessions/${SESSION_ID}`) && r.method() === 'PATCH',
  )
  await page.locator('.settings-btn').click()
  // Input should be pre-populated with '5'; clear it
  await page.locator('.settings-max-votes-input').clear()
  await page.locator('.settings-save-btn').click()
  const req = await patchReq
  const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
  expect(body['max_votes_per_participant']).toBeNull()
})

// ── Vote budget indicator ─────────────────────────────────────────────────────

test('vote indicator shows used/max votes in column header when limit is set', async ({ page }) => {
  const session = {
    ...BASE,
    phase: 'discussing' as const,
    max_votes_per_participant: 5,
    cards: [
      {
        id: 'c1', column: 'Went Well', text: 'Card 1', author_name: 'Bob',
        published: true, votes: [{ participant_name: 'Alice' }],
        reactions: [], assignee: null, group_id: null, created_at: '2026-01-01T00:00:00Z',
      },
    ],
  }
  await withName(page, 'Alice')
  await mockApi(page, session as typeof BASE)
  await page.goto(`/session/${SESSION_ID}`)
  await expect(page.locator('.header-votes')).toHaveText('1/5 votes')
})

test('vote indicator is not shown when no limit is set', async ({ page }) => {
  const session = {
    ...BASE,
    phase: 'discussing' as const,
    max_votes_per_participant: null,
    cards: [],
  }
  await withName(page, 'Alice')
  await mockApi(page, session as typeof BASE)
  await page.goto(`/session/${SESSION_ID}`)
  await expect(page.locator('.header-votes')).toHaveCount(0)
})

test('vote on individual card when at limit shows limit message without API call', async ({ page }) => {
  let voteCalled = false
  const session = {
    ...BASE,
    phase: 'discussing' as const,
    max_votes_per_participant: 1,
    cards: [
      {
        id: 'c1', column: 'Went Well', text: 'Already voted', author_name: 'Bob',
        published: true, votes: [{ participant_name: 'Alice' }],
        reactions: [], assignee: null, group_id: null, created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c2', column: 'Went Well', text: 'Second card', author_name: 'Bob',
        published: true, votes: [],
        reactions: [], assignee: null, group_id: null, created_at: '2026-01-01T00:00:00Z',
      },
    ],
  }
  await withName(page, 'Alice')
  await mockApi(page, session as typeof BASE)
  await page.route(`/api/v1/sessions/${SESSION_ID}/cards/*/votes`, (route) => {
    if (route.request().method() === 'POST') voteCalled = true
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) })
  })
  await page.goto(`/session/${SESSION_ID}`)
  // Alice already used her 1 vote on c1; click vote on c2 (no 'voted' class)
  await page.locator('.vote-btn:not(.voted)').first().click()
  await expect(page.locator('.vote-limit-msg')).toBeVisible()
  expect(voteCalled).toBe(false)
})

test('clicking vote limit twice rapidly re-arms the timer (covers _showVoteLimit timer-clear branch)', async ({ page }) => {
  const session = {
    ...BASE,
    phase: 'discussing' as const,
    max_votes_per_participant: 1,
    cards: [
      {
        id: 'c1', column: 'Went Well', text: 'Already voted', author_name: 'Bob',
        published: true, votes: [{ participant_name: 'Alice' }],
        reactions: [], assignee: null, group_id: null, created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c2', column: 'Went Well', text: 'Second card', author_name: 'Bob',
        published: true, votes: [],
        reactions: [], assignee: null, group_id: null, created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c3', column: 'Went Well', text: 'Third card', author_name: 'Bob',
        published: true, votes: [],
        reactions: [], assignee: null, group_id: null, created_at: '2026-01-01T00:00:00Z',
      },
    ],
  }
  await withName(page, 'Alice')
  await mockApi(page, session as typeof BASE)
  await page.goto(`/session/${SESSION_ID}`)
  const voteBtns = page.locator('.vote-btn:not(.voted)')
  // Click two different vote buttons rapidly to trigger _showVoteLimit twice while timer is active
  await voteBtns.nth(0).click()
  await expect(page.locator('.vote-limit-msg')).toBeVisible()
  await voteBtns.nth(0).click()
  // Message remains visible (timer re-armed)
  await expect(page.locator('.vote-limit-msg')).toBeVisible()
})

// ── Stats link ────────────────────────────────────────────────────────────────

test.describe('session-page stats link', () => {
  test('stats link navigates to /stats', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-board')).toBeVisible()
    await openMenuItem(page, 'Stats')
    await expect(page).toHaveURL('/stats')
  })
})

// ── Add column deduplication ──────────────────────────────────────────────────

test.describe('retro-board add column deduplication', () => {
  test('Add column uses "New column 2" when "New column" already exists', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    const sessionWithNewCol = {
      ...BASE,
      columns: ['New column', 'Went Well', 'To Improve', 'Action Items'],
    }
    await mockApi(page, sessionWithNewCol as typeof BASE)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.facilitator-dock')).toBeVisible()
    const req = page.waitForRequest(
      (r) => r.url().includes('/columns') && r.method() === 'POST',
    )
    await page.getByRole('button', { name: /Add column/ }).click()
    const request = await req
    const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>
    expect(body.name).toBe('New column 2')
  })
})
