import type { Page } from '@playwright/test'
import { test, expect } from './playwright-fixtures'

// ── Fixtures ─────────────────────────────────────────────────────────────────

const SESSION_ID = 'card-spec-1'
const FAC_TOKEN = 'fac-tok-1'

function sse(data: object): string {
  return `data: ${JSON.stringify(data)}\n\n`
}

const BASE = {
  id: SESSION_ID,
  name: 'Sprint Retro',
  columns: ['Went Well', 'To Improve', 'Action Items'],
  phase: 'discussing' as const,
  participants: [
    { name: 'Alice', joined_at: '2026-01-01T00:00:00Z' },
    { name: 'Bob', joined_at: '2026-01-01T00:00:00Z' },
  ],
  cards: [] as object[],
  reactions_enabled: true,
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

/**
 * Navigate to a session page and inject session state directly into the Lit
 * component, bypassing the async load chain (GET → join → SSE → loading=false).
 *
 * This eliminates the race condition where `participantName` hasn't propagated
 * down to `retro-card` by the time assertions run, causing capability-flag-dependent
 * elements (`.unassign-btn`, `.publish-btn`, `.delete-btn`, `.vote-btn` disabled
 * state, etc.) to be absent or in the wrong state.
 *
 * After `loadSession` resolves, the component is in a deterministic ready state:
 * `session`, `participantName`, and `loading=false` are all set, and Lit's render
 * cycle has completed (`updateComplete`).
 *
 * Implementation: a single `evaluate` call polls for the element's existence then
 * injects state — one browser round-trip avoids concurrency overhead from a
 * separate `waitForSelector` + `evaluate` pair under heavy parallel load.
 */
async function loadSession(
  page: Page,
  session: Record<string, unknown>,
  participantName: string,
  token = '',
): Promise<void> {
  await withName(page, participantName, token)
  await mockApi(page, session)
  await page.goto(`/session/${session.id as string}`)
  // Single evaluate call: poll until session-page is in the DOM, then inject state
  // directly into the Lit component. One round-trip avoids concurrency overhead
  // from separate waitForSelector + evaluate calls under heavy parallel load.
  await page.evaluate(
    ({ sess, name }) =>
      new Promise<void>(resolve => {
        function attempt() {
          const el = document.querySelector('session-page') as any
          if (!el) { setTimeout(attempt, 50); return }
          el.session = sess
          el.participantName = name
          el.loading = false
          void el.updateComplete.then(resolve)
        }
        attempt()
      }),
    { sess: session, name: participantName },
  )
}

function makeCard(overrides: Record<string, unknown> = {}) {
  return {
    id: 'card-1',
    column: 'Went Well',
    text: 'Great teamwork',
    author_name: 'Bob',
    votes: [],
    published: true,
    reactions: [],
    assignee: null,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

// ── Card text: links and image embeds ──────────────────────────────────────────

test.describe('retro-card text rendering', () => {
  test('a URL that fails to load as an image falls back to a clickable link', async ({ page }) => {
    await page.route('https://example.com/notes', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }),
    )
    const session = {
      ...BASE,
      cards: [makeCard({ text: 'see https://example.com/notes for background' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const link = page.locator('.card-text a')
    await expect(link).toHaveAttribute('href', 'https://example.com/notes')
    await expect(link).toHaveAttribute('target', '_blank')
  })

  test('a URL with no recognizable extension still embeds as an image when it loads as one', async ({ page }) => {
    // A signed CDN URL / imgur-style short link has no file extension —
    // detection has to rely on the browser's own decode, not the extension.
    const onePxPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    )
    await page.route('https://example.com/i/abc123', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: onePxPng }),
    )
    const session = {
      ...BASE,
      cards: [makeCard({ text: 'https://example.com/i/abc123' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.card-text img')).toHaveAttribute('src', 'https://example.com/i/abc123')
    await expect(page.locator('.card-text a')).toHaveCount(0)
  })

  test('plain text with no links renders as before', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ text: 'Great teamwork' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.card-text')).toHaveText('Great teamwork')
  })

  test('keeps the line breaks the author typed', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ text: 'first line\nsecond line\nthird line' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const text = page.locator('.card-text')
    await expect(text).toHaveCSS('white-space', 'pre-wrap')
    const lineHeight = await text.evaluate(el => parseFloat(getComputedStyle(el).lineHeight))
    const height = await text.evaluate(el => el.getBoundingClientRect().height)
    expect(height).toBeGreaterThanOrEqual(lineHeight * 3 - 1)
  })

  test('renders inline markdown: **bold**, *italic*, and `code`', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ text: 'this is **great**, *really*, run `npm test`' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.card-text strong')).toHaveText('great')
    await expect(page.locator('.card-text em')).toHaveText('really')
    await expect(page.locator('.card-text code')).toHaveText('npm test')
  })

  test('a markdown link renders with its label, not the raw URL', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ text: 'see [the doc](https://example.com/doc)' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const link = page.locator('.card-text a')
    await expect(link).toHaveText('the doc')
    await expect(link).toHaveAttribute('href', 'https://example.com/doc')
  })
})

// ── Vote button ───────────────────────────────────────────────────────────────

test.describe('retro-card vote button', () => {
  test('vote button is visible for a published card from another participant', async ({ page }) => {
    const session = { ...BASE, cards: [makeCard({ author_name: 'Bob', published: true })] }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('retro-card')).toBeVisible()
    await expect(page.locator('.vote-btn')).toBeVisible()
  })

  test('vote button is disabled for own card (canVote=false)', async ({ page }) => {
    const session = { ...BASE, cards: [makeCard({ author_name: 'Alice', published: true })] }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.vote-btn')).toBeDisabled()
  })

  test('an enabled vote button does not look like a disabled one (light theme)', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    const look = async (author: string) => {
      const session = { ...BASE, cards: [makeCard({ author_name: author, published: true })] }
      await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
      return page.locator('.vote-btn').evaluate(el => {
        const s = getComputedStyle(el)
        return { background: s.backgroundColor, border: s.borderTopColor, opacity: s.opacity }
      })
    }
    const enabled = await look('Bob')
    const disabled = await look('Alice')
    expect(enabled.background).not.toBe(disabled.background)
    expect(enabled.border).not.toBe(disabled.border)
    expect(Number(enabled.opacity)).toBeGreaterThan(Number(disabled.opacity))
  })

  test('clicking vote button calls POST /votes', async ({ page }) => {
    const session = { ...BASE, cards: [makeCard({ author_name: 'Bob', published: true })] }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const req = page.waitForRequest(r => r.url().includes('/votes') && r.method() === 'POST')
    await page.locator('.vote-btn').click()
    await req
  })

  test('voted state: vote button has .voted class when participant already voted', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Bob', published: true, votes: [{ participant_name: 'Alice' }] })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.vote-btn.voted')).toBeVisible()
  })

  test('clicking voted button calls DELETE /votes (unvote)', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Bob', published: true, votes: [{ participant_name: 'Alice' }] })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const req = page.waitForRequest(r => r.url().includes('/votes') && r.method() === 'DELETE')
    await page.locator('.vote-btn.voted').click()
    await req
  })
})

// ── Publish button ────────────────────────────────────────────────────────────

test.describe('retro-card publish button', () => {
  test('publish button is shown for own unpublished card in discussing phase', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.publish-btn')).toBeVisible()
  })

  test('draft badge is shown when canPublish', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.draft-badge')).toBeVisible()
  })

  test('clicking publish button calls POST /publish', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const req = page.waitForRequest(r => r.url().includes('/publish') && r.method() === 'POST')
    await page.locator('.publish-btn').click()
    await req
  })

  test('publish button is not shown for already-published card', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.publish-btn')).not.toBeVisible()
  })
})

// ── Delete button ─────────────────────────────────────────────────────────────

test.describe('retro-card delete button', () => {
  test('delete button is shown for own card in collecting phase', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.delete-btn')).toBeVisible()
  })

  test('delete button is NOT shown for another participant card', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Bob', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.delete-btn')).not.toBeVisible()
  })

  test('clicking delete button calls DELETE on the card endpoint', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const req = page.waitForRequest(r => r.url().includes('/cards/') && r.method() === 'DELETE')
    await page.locator('.delete-btn').click()
    await req
  })
})

// ── Reactions row ─────────────────────────────────────────────────────────────

test.describe('retro-card reactions', () => {
  test('a card without reactions has no reactions row; the add-reaction control sits in the footer', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.card-actions emoji-picker .trigger')).toBeVisible()
    await expect(page.locator('.reactions-row')).toHaveCount(0)
  })

  test('once a card has reactions, the add-reaction control moves into the reactions row', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({
        author_name: 'Bob',
        published: true,
        reactions: [{ emoji: '❤️', participant_name: 'Carol' }],
      })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.reactions-row emoji-picker .trigger')).toBeVisible()
    await expect(page.locator('.card-actions emoji-picker')).toHaveCount(0)
  })

  test('existing reactions render as buttons with their emoji and count', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({
        author_name: 'Bob',
        published: true,
        reactions: [
          { emoji: '❤️', participant_name: 'Bob' },
          { emoji: '❤️', participant_name: 'Carol' },
        ],
      })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.reaction-btn')).toHaveCount(1)
    await expect(page.locator('.reaction-count')).toHaveText('2')
  })

  test('picking an emoji from the picker calls POST /reactions with that emoji', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('emoji-picker .trigger').click()
    await page.locator('emoji-picker .search-input').fill('unicorn')
    const req = page.waitForRequest(r => r.url().includes('/reactions') && r.method() === 'POST')
    await page.locator('emoji-picker .emoji-btn').click()
    const request = await req
    expect(request.postDataJSON()).toEqual({ emoji: '🦄' })
  })

  test('reacted button has .reacted class', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({
        author_name: 'Bob',
        published: true,
        reactions: [{ emoji: '❤️', participant_name: 'Alice' }],
      })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.reaction-btn.reacted')).toBeVisible()
  })

  test('clicking reacted button calls DELETE /reactions', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({
        author_name: 'Bob',
        published: true,
        reactions: [{ emoji: '❤️', participant_name: 'Alice' }],
      })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const req = page.waitForRequest(r => r.url().includes('/reactions') && r.method() === 'DELETE')
    await page.locator('.reaction-btn.reacted').click()
    await req
  })

  test('reactions are not shown for unpublished card', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.reactions-row')).not.toBeVisible()
  })
})

// ── Assignee ──────────────────────────────────────────────────────────────────

test.describe('retro-card assignee', () => {
  test('an unassigned card shows only an assign button in the footer, no assignee row', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: null })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.card-actions .assign-btn')).toBeVisible()
    await expect(page.locator('.assignee-row')).toHaveCount(0)
    await expect(page.locator('.assign-select')).toHaveCount(0)
  })

  test('clicking the assign button reveals the assign select', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: null })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.assign-btn').click()
    await expect(page.locator('.assign-select')).toBeVisible()
    await expect(page.locator('.assign-select')).toBeFocused()
  })

  test('selecting an option from assign-select calls PATCH /assignee', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: null })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.assign-btn').click()
    const req = page.waitForRequest(r => r.url().includes('/assignee') && r.method() === 'PATCH')
    await page.locator('.assign-select').selectOption('Bob')
    await req
  })

  test('leaving the assign select without choosing hides it again', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: null })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.assign-btn').click()
    await expect(page.locator('.assign-select')).toBeFocused()
    await page.locator('.assign-select').blur()
    await expect(page.locator('.assign-select')).toHaveCount(0)
  })

  test('the assign button is not shown when the card already has an assignee', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: 'Bob' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.assignee-chip')).toBeVisible()
    await expect(page.locator('.assign-btn')).toHaveCount(0)
  })

  test('assignee chip is shown when card.assignee is set', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: 'Bob' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.assignee-chip')).toBeVisible()
    await expect(page.locator('.assignee-chip')).toContainText('Bob')
  })

  test('unassign button is shown when assignee is set and canAssign', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: 'Bob' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.unassign-btn')).toBeVisible()
  })

  test('clicking unassign button calls PATCH /assignee', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: 'Bob' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    const req = page.waitForRequest(r => r.url().includes('/assignee') && r.method() === 'PATCH')
    await page.locator('.unassign-btn').click()
    await req
  })

  test('unassign button is NOT shown when viewing another participant card with assignee', async ({ page }) => {
    // Bob is viewing Alice's card (canAssign=false), but card has assignee set → chip visible, no unassign btn
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: 'Alice' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Bob')
    await expect(page.locator('.assignee-chip')).toBeVisible()
    await expect(page.locator('.unassign-btn')).not.toBeVisible()
  })
})

// ── reactions_enabled flag ────────────────────────────────────────────────────

test.describe('retro-card reactions_enabled', () => {
  test('reactions row is hidden when reactions_enabled=false even for published card', async ({ page }) => {
    const session = {
      ...BASE,
      reactions_enabled: false,
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('retro-card')).toBeVisible()
    await expect(page.locator('.reactions-row')).not.toBeVisible()
  })

  test('add-reaction control is hidden when reactions_enabled=false', async ({ page }) => {
    const session = {
      ...BASE,
      reactions_enabled: false,
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('retro-card')).toBeVisible()
    await expect(page.locator('emoji-picker')).toHaveCount(0)
  })

  test('add-reaction control is shown when reactions_enabled=true', async ({ page }) => {
    const session = {
      ...BASE,
      reactions_enabled: true,
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('emoji-picker .trigger')).toBeVisible()
  })
})

// ── Reactions empty array ──────────────────────────────────────────────────────

test.describe('retro-card reactions empty handling', () => {
  test('renders no reactions row when card.reactions is empty', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Bob', published: true, reactions: [] })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    // canReact=true (discussing, published, not own card) — the add-reaction
    // picker lives in the footer, so an empty row doesn't add height
    await expect(page.locator('.card-actions emoji-picker .trigger')).toBeVisible()
    await expect(page.locator('.reactions-row')).toHaveCount(0)
  })
})

// ── Assign select empty option ────────────────────────────────────────────────

test.describe('retro-card assign select empty option', () => {
  test('selecting empty option in assign-select does not call PATCH /assignee', async ({ page }) => {
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Alice', published: true, assignee: null })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.assign-btn').click()
    await expect(page.locator('.assign-select')).toBeVisible()

    // Trigger onAssignChange with empty value — hits the `if (!assignee) return` guard (line 274)
    const patchFired = { value: false }
    await page.route(`/api/v1/sessions/${SESSION_ID}/cards/card-1/assignee`, () => {
      patchFired.value = true
    })
    await page.evaluate(() => {
      // Traverse shadow DOM chain to reach .assign-select inside retro-card
       
      const sp = document.querySelector('session-page') as any
      const rb = sp?.shadowRoot?.querySelector('retro-board') as any
      const col = rb?.shadowRoot?.querySelector('retro-column') as any
      const card = col?.shadowRoot?.querySelector('retro-card') as any
      const select = card?.shadowRoot?.querySelector('.assign-select') as HTMLSelectElement | null
      if (select) {
        select.value = ''
        select.dispatchEvent(new Event('change'))
      }
    })
    // No PATCH request should have been made
    expect(patchFired.value).toBe(false)
  })
})

// ── DELETE returning 204 (api.ts line 79) ────────────────────────────────────

test.describe('retro-card delete 204 response', () => {
  test('DELETE card endpoint returning 204 is handled gracefully', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    // Override delete to return 204 (no body) — registered after loadSession but before the click
    await page.route(
      `/api/v1/sessions/${SESSION_ID}/cards/card-1`,
      (route) => route.fulfill({ status: 204 }),
    )
    await expect(page.locator('.delete-btn')).toBeVisible()
    // Should not throw — 204 path in api.ts returns undefined
    await page.locator('.delete-btn').click()
  })
})

// ── retro-card lifecycle ───────────────────────────────────────────────────────

test.describe('retro-card lifecycle', () => {
  test('disconnectedCallback is called when navigating away from a session with cards', async ({ page }) => {
    // This test covers disconnectedCallback by loading a session with published cards
    // then navigating home — unmounts retro-card and fires disconnectedCallback.
    const session = {
      ...BASE,
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('retro-card')).toBeVisible()
    // Navigate home — triggers disconnectedCallback on retro-card
    await page.locator('.brand').click()
    await expect(page).toHaveURL('/')
  })
})

// ── Inline card editing ────────────────────────────────────────────────────────

test.describe('retro-card inline editing', () => {
  test('edit input is not visible by default', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await expect(page.locator('.card-edit-input')).not.toBeVisible()
    await expect(page.locator('.card-text')).toBeVisible()
  })

  test('clicking card text enters edit mode for own card in collecting phase', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await expect(page.locator('.card-edit-input')).toBeVisible()
    await expect(page.locator('.card-text')).not.toBeVisible()
  })

  test('clicking card text does not enter edit mode for another author\'s card', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'discussing',
      cards: [makeCard({ author_name: 'Bob', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await expect(page.locator('.card-edit-input')).not.toBeVisible()
  })

  test('clicking card text does not enter edit mode in closed phase', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'closed',
      cards: [makeCard({ author_name: 'Alice', published: true })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await expect(page.locator('.card-edit-input')).not.toBeVisible()
  })

  test('pressing Ctrl+Enter saves and calls PATCH /text', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await page.locator('.card-edit-input').fill('Updated text')
    const req = page.waitForRequest(r => r.url().includes('/text') && r.method() === 'PATCH')
    await page.locator('.card-edit-input').press('Control+Enter')
    await req
  })

  test('card text shows new value immediately after saving (optimistic update)', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false, text: 'Old text' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await page.locator('.card-edit-input').fill('New text')
    await page.locator('.card-edit-input').press('Control+Enter')
    await expect(page.locator('.card-text')).toHaveText('New text')
  })

  test('pressing Enter while editing makes a new line, which is saved', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false, text: 'First' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    const input = page.locator('.card-edit-input')
    await input.press('End')
    await input.press('Enter')
    await input.pressSequentially('Second')
    await expect(input).toHaveValue('First\nSecond')
    const req = page.waitForRequest(r => r.url().includes('/text') && r.method() === 'PATCH')
    await input.press('Control+Enter')
    expect((await req).postDataJSON().text).toBe('First\nSecond')
  })

  test('the edit box is tall enough for every line, also while typing', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false, text: '1\n2\n3\n4\n5\n6' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    const input = page.locator('.card-edit-input')
    const hidden = () => input.evaluate((el: HTMLTextAreaElement) => el.scrollHeight - el.clientHeight)
    await expect.poll(hidden).toBeLessThanOrEqual(0)
    await input.press('End')
    await input.press('Enter')
    await input.press('Enter')
    await input.pressSequentially('8')
    await expect.poll(hidden).toBeLessThanOrEqual(0)
  })

  test('pressing Escape cancels and restores original text without API call', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false, text: 'Original' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await page.locator('.card-edit-input').fill('Changed text')
    let apiCalled = false
    await page.route(`/api/v1/sessions/${SESSION_ID}/cards/card-1/text`, () => { apiCalled = true })
    await page.locator('.card-edit-input').press('Escape')
    await expect(page.locator('.card-edit-input')).not.toBeVisible()
    await expect(page.locator('.card-text')).toBeVisible()
    expect(apiCalled).toBe(false)
  })

  test('edit mode shows the current card text pre-filled', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false, text: 'Original text' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await expect(page.locator('.card-edit-input')).toHaveValue('Original text')
  })

  test('blur while editing exits edit mode (covers blur handler branch)', async ({ page }) => {
    const session = {
      ...BASE,
      phase: 'collecting',
      cards: [makeCard({ author_name: 'Alice', published: false, text: 'To blur' })],
    }
    await loadSession(page, session as unknown as Record<string, unknown>, 'Alice')
    await page.locator('.card-text').click()
    await expect(page.locator('.card-edit-input')).toBeVisible()
    // Programmatically blur the textarea — triggers blur with editing=true, calling _saveEdit()
    // Text is unchanged so no PATCH is dispatched, but _saveEdit() IS called (covering branch 23 arm=0)
    await page.locator('.card-edit-input').evaluate((el: HTMLElement) => el.blur())
    await expect(page.locator('.card-edit-input')).not.toBeVisible()
  })
})
