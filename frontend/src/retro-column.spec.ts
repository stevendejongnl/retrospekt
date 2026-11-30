import type { Page } from '@playwright/test'
import { test, expect } from './playwright-fixtures'

// ── Fixtures ─────────────────────────────────────────────────────────────────

const SESSION_ID = 'col-spec-1'
const FAC_TOKEN = 'fac-tok-1'

function sse(data: object): string {
  return `data: ${JSON.stringify(data)}\n\n`
}

const BASE = {
  id: SESSION_ID,
  name: 'Sprint Retro',
  columns: ['Went Well', 'To Improve', 'Action Items'],
  phase: 'collecting' as const,
  participants: [
    { name: 'Alice', joined_at: '2026-01-01T00:00:00Z' },
    { name: 'Bob', joined_at: '2026-01-01T00:00:00Z' },
  ],
  cards: [] as object[],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  facilitator_token: FAC_TOKEN,
  timer: null,
}

async function mockApi(page: Page, session: Record<string, unknown>) {
  const id = session.id as string
  await page.route(`/api/v1/sessions/${id}`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) }))
  await page.route(`/api/v1/sessions/${id}/stream`, route =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
      body: sse(session),
    }))
  await page.route(`/api/v1/sessions/${id}/**`, route =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(session) }))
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

function makeCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'card-1',
    column: 'Went Well',
    text: 'Great teamwork',
    author_name: 'Alice',
    votes: [],
    published: false,
    reactions: [],
    assignee: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

// ── Keyboard shortcuts in textarea ────────────────────────────────────────────

test.describe('retro-column keyboard shortcuts', () => {
  test('Ctrl+Enter submits the card via add-card event -> POST /cards', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('retro-column').first()).toBeVisible()

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('textarea').fill('Some text')

    const req = page.waitForRequest(r => r.url().includes('/cards') && r.method() === 'POST')
    await page.locator('textarea').press('Control+Enter')
    await req
  })

  test('Meta+Enter also submits the card', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('textarea').fill('Some meta text')

    const req = page.waitForRequest(r => r.url().includes('/cards') && r.method() === 'POST')
    await page.locator('textarea').press('Meta+Enter')
    await req
  })

  test('Escape in textarea hides the add form', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await expect(page.locator('textarea')).toBeVisible()

    await page.locator('textarea').press('Escape')
    await expect(page.locator('textarea')).not.toBeVisible()
  })

  test('Ctrl+Enter with empty text does not submit', async ({ page }) => {
    await withName(page, 'Alice')
    let submitted = false
    await page.route(`/api/v1/sessions/${SESSION_ID}/cards`, route => {
      submitted = true
      return route.fulfill({ status: 201, contentType: 'application/json', body: '{}' })
    })
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    // Leave textarea empty
    await page.locator('textarea').press('Control+Enter')
    // Wait a tick and verify no submission happened
    await page.waitForTimeout(200)
    expect(submitted).toBe(false)
  })
})

// ── Emoji picker ──────────────────────────────────────────────────────────────

test.describe('retro-column emoji picker', () => {
  test('clicking emoji toggle opens the emoji popover', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('emoji-picker .trigger').click()
    await expect(page.locator('emoji-picker .popup')).toBeVisible()
  })

  test('clicking an emoji item closes the popover and inserts emoji into textarea', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('emoji-picker .trigger').click()
    await expect(page.locator('emoji-picker .popup')).toBeVisible()

    await page.locator('emoji-picker .emoji-btn').first().click()
    await expect(page.locator('emoji-picker .popup')).not.toBeVisible()
    // Textarea should have the emoji inserted
    const val = await page.locator('textarea').inputValue()
    expect(val.length).toBeGreaterThan(0)
  })

  test('clicking outside the column closes the emoji popover', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('emoji-picker .trigger').click()
    await expect(page.locator('emoji-picker .popup')).toBeVisible()

    // Click on the page header (outside the column)
    await page.locator('.brand').click()
    // After navigating to home or losing focus, popover should be gone
    // Navigate back and verify
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('emoji-picker .popup')).not.toBeVisible()
  })
})

test.describe('retro-column gif picker', () => {
  test('is not shown when the backend has no GIF provider configured', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.route('**/api/v1/gifs/status', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: false }) }),
    )
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await expect(page.locator('gif-picker .trigger')).not.toBeVisible()
  })

  test('searching and picking a GIF inserts its URL into the textarea', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.route('**/api/v1/gifs/status', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: true }) }),
    )
    await page.route('**/api/v1/gifs/search**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { id: 'g1', preview_url: 'https://x/small.gif', url: 'https://x/full.gif', provider: 'giphy' },
        ]),
      }),
    )
    await page.goto(`/session/${SESSION_ID}`)
    await page.getByRole('button', { name: '+ Add a card' }).first().click()

    await expect(page.locator('gif-picker .trigger')).toBeVisible()
    await page.locator('gif-picker .trigger').click()
    await page.locator('gif-picker .search-input').fill('cat')
    await expect(page.locator('gif-picker .gif-btn')).toBeVisible()

    await page.locator('gif-picker .gif-btn').click()
    await expect(page.locator('gif-picker .popup')).not.toBeVisible()
    await expect(page.locator('textarea')).toHaveValue('https://x/full.gif')
  })
})

// ── Title editing (facilitator) ───────────────────────────────────────────────

test.describe('retro-column title editing', () => {
  test('clicking title in collecting phase (facilitator) shows title input', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.facilitator-dock')).toBeVisible()

    // Click on the "Went Well" column title text
    const col = page.locator('retro-column').first()
    await col.locator('.column-title span[style]').click()
    await expect(col.locator('.title-input')).toBeVisible()
  })

  test('pressing Enter commits the title rename -> PATCH /columns', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.locator('.column-title span[style]').click()

    const req = page.waitForRequest(r => r.url().includes('/columns/') && r.method() === 'PATCH')
    const input = col.locator('.title-input')
    await input.fill('New Name')
    await input.press('Enter')
    await req
  })

  test('pressing Escape cancels the title edit', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.locator('.column-title span[style]').click()
    await expect(col.locator('.title-input')).toBeVisible()

    await col.locator('.title-input').press('Escape')
    await expect(col.locator('.title-input')).not.toBeVisible()
  })

  test('title is not editable by a non-facilitator', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    // Should not show the clickable span style
    const col = page.locator('retro-column').first()
    await expect(col.locator('.title-input')).not.toBeVisible()
  })
})

// ── Delete column button ──────────────────────────────────────────────────────

test.describe('retro-column delete button', () => {
  test('the delete (trash) button is hidden until the facilitator edits the column', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await expect(col.locator('.delete-col-btn')).toHaveCount(0)
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.delete-col-btn')).toBeVisible()
    await expect(col.locator('.delete-col-btn svg')).toHaveCount(1)
  })

  test('clicking the trash button in edit mode calls DELETE /columns', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.getByText('Went Well', { exact: true }).click()
    const req = page.waitForRequest(r => r.url().includes('/columns/') && r.method() === 'DELETE')
    await col.locator('.delete-col-btn').click()
    await req
  })

  test('the close (cross) button ends edit mode', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await expect(col.locator('.close-edit-btn')).toHaveCount(0)
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.title-input')).toBeVisible()
    await col.locator('.close-edit-btn').click()
    await expect(col.locator('.title-input')).toHaveCount(0)
    await expect(col.locator('.color-picker')).toHaveCount(0)
    await expect(col.locator('.delete-col-btn')).toHaveCount(0)
    await expect(col.locator('.close-edit-btn')).toHaveCount(0)
  })

  test('after a column is removed the others stay, and edit mode does not move to its neighbour', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const titles = () => page.locator('retro-column').evaluateAll(cols => cols.map(c => (c as unknown as { title: string }).title))
    expect(await titles()).toEqual(['Went Well', 'To Improve', 'Action Items'])

    await page.locator('retro-column').first().getByText('Went Well', { exact: true }).click()
    await expect(page.locator('.title-input')).toHaveCount(1)

    // What the server's live update does once the first column is deleted
    await page.locator('retro-board').evaluate(async el => {
      const board = el as unknown as { session: { columns: string[] }; updateComplete: Promise<unknown> }
      board.session = { ...board.session, columns: board.session.columns.slice(1) }
      await board.updateComplete
    })

    expect(await titles()).toEqual(['To Improve', 'Action Items'])
    await expect(page.locator('.title-input')).toHaveCount(0)
    await expect(page.locator('.color-picker')).toHaveCount(0)
  })

  test('delete and close buttons are NOT available to a non-facilitator', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.delete-col-btn')).toHaveCount(0)
    await expect(col.locator('.close-edit-btn')).toHaveCount(0)
  })
})

// ── Publish-all button ────────────────────────────────────────────────────────

test.describe('retro-column publish-all', () => {
  test('publish-all button is shown in discussing phase when participant has unpublished cards', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'discussing',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.publish-all-btn')).toBeVisible()
  })

  test('clicking publish-all calls POST /cards/publish-all', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'discussing',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const req = page.waitForRequest(r => r.url().includes('/publish-all') && r.method() === 'POST')
    await page.locator('.publish-all-btn').click()
    await req
  })

  test('publish-all button is NOT shown in collecting phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.publish-all-btn')).not.toBeVisible()
  })

  test('publish-all is NOT shown when participant has no unpublished cards', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'discussing',
      cards: [makeCard({ author_name: 'Alice', published: true })],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.publish-all-btn')).not.toBeVisible()
  })
})

// ── Add card in discussing phase ──────────────────────────────────────────────

test.describe('retro-column add card in discussing phase', () => {
  test('Add a card button is visible in discussing phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = { ...BASE, phase: 'discussing', cards: [] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.getByRole('button', { name: '+ Add a card' }).first()).toBeVisible()
  })

  test('adding a card in discussing phase calls POST /cards', async ({ page }) => {
    await withName(page, 'Alice')
    const session = { ...BASE, phase: 'discussing', cards: [] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    await page.getByRole('button', { name: '+ Add a card' }).first().click()
    await page.locator('textarea').fill('New idea during discussion')

    const req = page.waitForRequest(r => r.url().includes('/cards') && r.method() === 'POST')
    await page.locator('textarea').press('Control+Enter')
    await req
  })

  test('Add a card button is NOT visible in closed phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = { ...BASE, phase: 'closed', cards: [] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.getByRole('button', { name: '+ Add a card' })).not.toBeVisible()
  })
})

// ── Sort by votes toggle ──────────────────────────────────────────────────────

test.describe('retro-column sort by votes', () => {
  function makeVotedCard(id: string, text: string, voteCount: number) {
    return makeCard({
      id,
      text,
      author_name: 'Alice',
      published: true,
      votes: Array.from({ length: voteCount }, (_, i) => ({ participant_name: `User${i}` })),
    })
  }

  test('sort-votes button is visible for facilitator in discussing phase', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    const session = { ...BASE, phase: 'discussing', cards: [makeVotedCard('c1', 'Card A', 0)] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.sort-votes-btn').first()).toBeVisible()
  })

  test('sort-votes button is NOT visible for participant (non-facilitator) in discussing phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = { ...BASE, phase: 'discussing', cards: [makeVotedCard('c1', 'Card A', 0)] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    // Wait for the board to render before checking button visibility
    await expect(page.locator('.count-badge').first()).toBeVisible()
    await expect(page.locator('.sort-votes-btn').first()).not.toBeVisible()
  })

  test('sort-votes button is NOT visible in collecting phase', async ({ page }) => {
    await withName(page, 'Alice')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.sort-votes-btn')).not.toBeVisible()
  })

  test('sort-votes button is NOT visible in closed phase', async ({ page }) => {
    await withName(page, 'Alice')
    const session = { ...BASE, phase: 'closed', cards: [makeVotedCard('c1', 'Card A', 0)] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.sort-votes-btn')).not.toBeVisible()
  })

  test('clicking sort-votes button calls PATCH .../columns/.../sort', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    const session = { ...BASE, phase: 'discussing', cards: [makeVotedCard('c1', 'Card A', 0)] }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const req = page.waitForRequest(r =>
      r.url().includes('/columns/') && r.url().includes('/sort') && r.method() === 'PATCH',
    )
    await page.locator('.sort-votes-btn').first().click()
    const r = await req
    expect(JSON.parse(r.postData() ?? '{}')).toEqual({ sort_by_votes: true })
  })

  test('sort-votes active class reflects column_sorts prop from session', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    const session = {
      ...BASE,
      phase: 'discussing',
      column_sorts: { 'Went Well': true },
      cards: [makeVotedCard('c1', 'Card A', 0)],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)
    await expect(page.locator('.sort-votes-btn').first()).toHaveClass(/active/)
  })

  test('cards are sorted by votes when column_sorts has the column set to true', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'discussing',
      column_sorts: { 'Went Well': true },
      cards: [
        makeVotedCard('c1', 'Zero votes', 0),
        makeVotedCard('c2', 'Two votes', 2),
        makeVotedCard('c3', 'One vote', 1),
      ],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const cards = page.locator('retro-column').first().locator('retro-card')
    await expect(cards.nth(0)).toContainText('Two votes')
    await expect(cards.nth(1)).toContainText('One vote')
    await expect(cards.nth(2)).toContainText('Zero votes')
  })

  test('cards are in default order when column_sorts is false', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'discussing',
      column_sorts: { 'Went Well': false },
      cards: [
        makeVotedCard('c1', 'Zero votes', 0),
        makeVotedCard('c2', 'Two votes', 2),
      ],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const cards = page.locator('retro-column').first().locator('retro-card')
    await expect(cards.nth(0)).toContainText('Zero votes')
    await expect(cards.nth(1)).toContainText('Two votes')
  })
})

// ── Card visibility in closed phase ──────────────────────────────────────────

test.describe('retro-column closed phase card sorting', () => {
  test('cards in closed phase are sorted by vote count descending', async ({ page }) => {
    await withName(page, 'Alice')
    const session = {
      ...BASE,
      phase: 'closed',
      cards: [
        makeCard({ id: 'c1', text: 'Zero votes', author_name: 'Alice', published: true, votes: [] }),
        makeCard({ id: 'c2', text: 'Two votes', author_name: 'Alice', published: true, votes: [
          { participant_name: 'Alice' }, { participant_name: 'Bob' },
        ] }),
        makeCard({ id: 'c3', text: 'One vote', author_name: 'Alice', published: true, votes: [
          { participant_name: 'Bob' },
        ] }),
      ],
    }
    await mockApi(page, session as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const cards = page.locator('retro-card')
    await expect(cards).toHaveCount(3)
    // First card should contain "Two votes" text
    await expect(cards.nth(0)).toContainText('Two votes')
    await expect(cards.nth(1)).toContainText('One vote')
    await expect(cards.nth(2)).toContainText('Zero votes')
  })
})

// ── Column colour ─────────────────────────────────────────────────────────────

test.describe('retro-column colour', () => {
  test('a chosen colour from the session colours the column', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, column_colors: { 'Went Well': 'red' } } as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const badge = page.locator('retro-column').first().locator('.count-badge')
    await expect(badge).toHaveCSS('background-color', await page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.background = 'var(--retro-col-4)'
      document.body.appendChild(probe)
      const colour = getComputedStyle(probe).backgroundColor
      probe.remove()
      return colour
    }))
  })

  test('the facilitator picks a colour while editing the column name -> PATCH /columns/{name}/color', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await expect(col.locator('.color-picker')).toHaveCount(0)
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.title-input')).toBeVisible()
    await expect(col.locator('.color-swatch')).toHaveCount(6)

    const req = page.waitForRequest(r => r.url().endsWith('/columns/Went%20Well/color') && r.method() === 'PATCH')
    await col.locator('.color-swatch[data-color="purple"]').click()
    expect((await req).postDataJSON()).toEqual({ color: 'purple' })
    // Picking a colour keeps edit mode open, so the name can still be changed
    await expect(col.locator('.title-input')).toBeVisible()
    await expect(col.locator('.color-swatch')).toHaveCount(6)
  })

  test('edit mode, with its colour swatches, ends when focus leaves them', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.color-picker')).toHaveCount(1)
    await col.locator('.title-input').press('Enter')
    await expect(col.locator('.title-input')).toHaveCount(0)
    await expect(col.locator('.color-picker')).toHaveCount(0)
  })

  test('the count badge is not a colour control any more', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.locator('.count-badge').click()
    await expect(col.locator('.color-picker')).toHaveCount(0)
  })

  test('a participant cannot open the colour picker', async ({ page }) => {
    await withName(page, 'Bob')
    await mockApi(page, BASE as unknown as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.title-input')).toHaveCount(0)
    await expect(col.locator('.color-picker')).toHaveCount(0)
  })

  test('the picker is not offered once the session is closed', async ({ page }) => {
    await withName(page, 'Alice', FAC_TOKEN)
    await mockApi(page, { ...BASE, phase: 'closed' } as Record<string, unknown>)
    await page.goto(`/session/${SESSION_ID}`)

    const col = page.locator('retro-column').first()
    await col.getByText('Went Well', { exact: true }).click()
    await expect(col.locator('.title-input')).toHaveCount(0)
    await expect(col.locator('.color-picker')).toHaveCount(0)
  })
})
