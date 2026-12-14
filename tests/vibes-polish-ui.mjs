import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const port = 5199

const self = { id: '11111111-1111-4111-8111-111111111111', username: 'studio', full_name: 'Studio User', role: 'dual' }
const other = { id: '22222222-2222-4222-8222-222222222222', username: 'maths101', full_name: 'Ada Lovelace', role: 'talent' }

function makePost(index, author = other) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    author_id: author.id,
    username: author.username,
    full_name: author.full_name,
    created_at: new Date(Date.UTC(2026, 10, 14, 12, 0 - index)).toISOString(),
    body: `Feed Vibe #${index} from ^${author.username} showcasing creative community work.`,
    media: [],
    likes: index + 2,
    replies: index,
    shares: index - 1,
    liked_by_me: false,
    reported_by_me: false,
  }
}

const page1Posts = Array.from({ length: 10 }, (_, i) =>
  makePost(i + 1, i === 1 ? { id: '33333333-3333-4333-8333-333333333333', username: 'craft_bento', full_name: 'Tunde Craft' } : other),
)
const page2Posts = Array.from({ length: 5 }, (_, i) => makePost(11 + i, other))

let server, browser
try {
  await mkdir('test-results', { recursive: true })
  server = await preview({ root, preview: { host: '127.0.0.1', port, strictPort: true } })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })

  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block' })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))

    let searchRequests = []
    let cursorCalls = 0
    let reportActions = []

    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      const method = route.request().method()
      const data = method === 'POST' ? route.request().postDataJSON() : {}
      const send = (payload, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) })

      if (url.pathname === '/api/auth') return send({ user: self, unreadCount: 0 })
      if (url.pathname === '/api/escrows') return send({ pendingCount: 0 })
      if (url.pathname === '/api/vibes') {
        if (method === 'GET') {
          const search = (url.searchParams.get('search') || '').trim()
          const before = url.searchParams.get('before')
          if (search) searchRequests.push(search)
          if (before === page1Posts[page1Posts.length - 1].id) {
            cursorCalls++
            return send({ posts: page2Posts, nextCursor: null, feed: 'for_you' })
          }
          const clean = search.replace(/^[@^]+/, '').toLowerCase()
          const source = [...page1Posts, ...page2Posts]
          const filtered = clean
            ? source.filter(
                (p) =>
                  p.body.toLowerCase().includes(search.toLowerCase()) ||
                  p.username.toLowerCase().includes(clean) ||
                  p.full_name.toLowerCase().includes(clean),
              )
            : page1Posts
          return send({
            posts: filtered,
            nextCursor: clean ? null : page1Posts[page1Posts.length - 1].id,
            feed: 'for_you',
          })
        }
        if (data.action === 'report' || data.action === 'unreport') {
          reportActions.push(data.action)
          return send({ reported: data.action === 'report' })
        }
        return send({ ok: true })
      }
      return send({ rooms: [], hats: [], items: [], notifications: [], unreadCount: 0 })
    })

    await page.goto(`http://127.0.0.1:${port}/vibes`)
    const articles = page.locator('article[aria-label^="Vibe by "]')
    await articles.first().waitFor()

    // 1. Deleted separate counts row; inline counts in front of action buttons
    assert.equal(await articles.first().locator('[aria-label="Vibe engagement counts"]').count(), 0)
    const actionsRow = articles.first().locator('[aria-label="Vibe actions"]')
    await actionsRow.waitFor()
    const actionText = await actionsRow.innerText()
    assert.match(actionText, /3\s*Like/)
    assert.match(actionText, /1\s*Comment/)
    assert.match(actionText, /0\s*Share/)

    // 2. Full-width posts on mobile (390px) & reduced post separation
    const box1 = await articles.nth(0).boundingBox()
    const box2 = await articles.nth(1).boundingBox()
    if (width < 640) {
      assert.ok(Math.abs(box1.x) < 1 && Math.abs(box1.width - width) < 2, `Expected full width at ${width}px, got ${JSON.stringify(box1)}`)
    } else {
      assert.ok(box1.width <= 662, `Desktop post width should stay within feed column: ${box1.width}`)
    }
    const gap = box2.y - (box1.y + box1.height)
    assert.ok(gap > 0 && gap <= 12, `Expected compact post separation (<=12px), got ${gap}px`)

    // 3. Locked / fixed "Hits & Vibes" heading and search box while scrolling + infinite scroll
    const heading = page.getByRole('heading', { name: 'Hits & Vibes' })
    const searchBox = page.getByRole('textbox', { name: 'Search Vibes posts and people' })
    const headBefore = await heading.boundingBox()
    const searchBefore = await searchBox.boundingBox()
    assert.ok(headBefore && searchBefore)

    // Scroll down deeply to trigger infinite scroll and verify header stays locked
    for (let step = 0; step < 5; step++) {
      await page.evaluate(() => {
        const scroller = document.scrollingElement || document.documentElement
        scroller.scrollTop += 650
        document.body.scrollTop += 650
      })
      await page.waitForTimeout(120)
    }

    // Infinite scroll should load page 2 automatically
    await page.getByText('Feed Vibe #15').waitFor()
    assert.ok(cursorCalls >= 1, 'Infinite scroll must automatically load next cursor page')

    const headAfter = await heading.boundingBox()
    const searchAfter = await searchBox.boundingBox()
    assert.ok(Math.abs(headAfter.y - headBefore.y) < 1.5, `Heading moved on scroll at ${width}px: ${headBefore.y} -> ${headAfter.y}`)
    assert.ok(Math.abs(searchAfter.y - searchBefore.y) < 1.5, `Search box moved on scroll at ${width}px: ${searchBefore.y} -> ${searchAfter.y}`)

    // Scroll back up to test flagging & username search cleanly
    await page.evaluate(() => {
      const scroller = document.scrollingElement || document.documentElement
      scroller.scrollTop = 0
      document.body.scrollTop = 0
    })

    // 4. Two-click flagging behavior: 1st click changes color + opens popup, 2nd click returns color
    const firstFlag = articles.first().getByRole('button', { name: /Report Vibe|Unflag Vibe/ })
    const originalColor = await firstFlag.evaluate((el) => getComputedStyle(el).color)
    await firstFlag.click()
    const flaggedColor = await firstFlag.evaluate((el) => getComputedStyle(el).color)
    assert.notEqual(flaggedColor, originalColor, 'First flag click must immediately change icon color')
    const reportDialog = page.getByRole('dialog', { name: 'Report this Vibe' })
    await reportDialog.waitFor()
    await reportDialog.getByRole('button', { name: 'Submit report' }).click()
    await reportDialog.waitFor({ state: 'detached' })
    assert.equal(await firstFlag.getAttribute('aria-pressed'), 'true')

    // Second click returns color back to original
    await firstFlag.click()
    assert.equal(await page.getByRole('dialog', { name: 'Report this Vibe' }).count(), 0)
    assert.equal(await firstFlag.getAttribute('aria-pressed'), 'false')
    const restoredColor = await firstFlag.evaluate((el) => getComputedStyle(el).color)
    assert.equal(restoredColor, originalColor, 'Second flag click must restore original color')
    assert.deepEqual(reportActions, ['report', 'unreport'])

    // 5. Search button & username recognition (^craft_bento)
    await searchBox.fill('^craft_bento')
    await page.getByRole('button', { name: 'Submit Search Vibes posts and people' }).click()
    await page.getByText('Feed Vibe #2 from ^craft_bento').waitFor()
    assert.equal(await articles.count(), 1)
    assert.ok(searchRequests.includes('^craft_bento'))
    await searchBox.fill('')
    await page.getByRole('button', { name: 'Submit Search Vibes posts and people' }).click()
    await page.getByText('Feed Vibe #1 from ^maths101').waitFor()

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `No horizontal overflow at ${width}px`)
    await page.screenshot({ path: `test-results/vibes-polish-${width}.png`, animations: 'disabled' })
    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log('All 7 Hits & Vibes improvements verified at 390px and 1280px.')
} finally {
  await browser?.close()
  if (server) await new Promise((resolve) => server.httpServer.close(resolve))
}
