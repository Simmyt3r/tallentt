// Path: tests/live-restructure-ui.mjs
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'

const vite = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { host: '127.0.0.1', port: 5189, strictPort: true },
})

const LIVE_SUBSCRIBERS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Afrobeats Acoustic Set',
    category: 'Music',
    status: 'live',
    username: 'ada_vocals',
    full_name: 'Adaeze Okafor',
    role: 'talent',
    viewer_count: 42,
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Lagos Contemporary Routine',
    category: 'Dance',
    status: 'live',
    username: 'tunde_moves',
    full_name: 'Tunde Bello',
    role: 'talent',
    viewer_count: 19,
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Runway Styling Breakdown',
    category: 'Fashion',
    status: 'live',
    username: 'zara_atelier',
    full_name: 'Zara Mensah',
    role: 'talent',
    viewer_count: 27,
  },
]

const REPLAY_ROOMS = [
  {
    id: '44444444-4444-4444-8444-444444444444',
    title: 'Evening Percussion Replay',
    category: 'Music',
    status: 'ended',
    username: 'ada_vocals',
    full_name: 'Adaeze Okafor',
    role: 'talent',
    replay_expires_at: new Date(Date.now() + 5 * 86400_000).toISOString(),
    bento_clip_count: 1,
  },
]

const BENTO_CLIPS = [
  {
    id: '55555555-5555-4555-8555-555555555555',
    title: '60s Vocal Warmup Highlight',
    duration_seconds: 58,
    clip_url: 'https://example.test/clip.mp4',
    username: 'ada_vocals',
    full_name: 'Adaeze Okafor',
    role: 'talent',
    stream_id: '44444444-4444-4444-8444-444444444444',
    hat_title: 'Studio Session',
  },
]

let browser
try {
  await vite.listen()
  await mkdir('test-results', { recursive: true })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })

  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      permissions: ['camera', 'microphone'],
    })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))

    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      const respond = (body) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

      if (url.pathname === '/api/auth') {
        if (url.searchParams.get('action') === 'notification-count') return respond({ unreadCount: 0 })
        return respond({
          user: {
            id: '11111111-1111-4111-8111-111111111111',
            username: 'talent_tester',
            fullName: 'Talent Tester',
            role: 'dual',
          },
        })
      }

      if (url.pathname === '/api/live') {
        if (url.searchParams.get('media_status') === '1') {
          return respond({ broadcast_ready: true, mode: 'platform' })
        }
        if (url.searchParams.get('my_moderation') === '1') {
          return respond({ active_strikes: 0, actions: [] })
        }
        if (url.searchParams.get('bento_clips') === '1') {
          return respond({ clips: BENTO_CLIPS })
        }
        if (url.searchParams.get('stage_competitions') === '1') {
          return respond({
            competitions: [
              {
                id: '66666666-6666-4666-8666-666666666666',
                title: 'Weekend Acoustic Battle',
                category: 'Music',
                stage_type: 'live',
                status: 'registration',
                participants: 1,
                max_contestants: 4,
                votes: 0,
                host_username: 'ada_vocals',
              },
            ],
            my_invitations: [],
          })
        }
        if (url.searchParams.get('stage_games') === '1') {
          return respond({
            catalog: [
              { game_code: 'chess', display_name: 'Chess', scope_stage: 'active_phase1', playable: true },
              { game_code: 'draughts', display_name: 'Draughts (Checkers)', scope_stage: 'active_phase1', playable: true },
            ],
            matches: [],
          })
        }
        const filter = url.searchParams.get('filter') || 'live_now'
        if (filter === 'replays') return respond({ rooms: REPLAY_ROOMS, live_now_count: 3 })
        if (filter === 'all') return respond({ rooms: [...LIVE_SUBSCRIBERS, ...REPLAY_ROOMS], live_now_count: 3 })
        return respond({ rooms: LIVE_SUBSCRIBERS, live_now_count: 3 })
      }

      return respond({})
    })

    // 1A: Chombutar Live layout checks
    await page.goto('http://127.0.0.1:5189/live')
    await page.getByRole('heading', { name: 'ChombuTar Live' }).waitFor()
    const bodyText = await page.locator('body').innerText()
    assert.equal(bodyText.includes('Preview your camera, add a title and start Live'), false, 'Descriptive copy should be removed')
    assert.equal(bodyText.includes('Viewers receive video and sound with a short delay'), false)

    // Horizontal live subscribers row + combined search/category filter scoped to subscribers
    const strip = page.getByRole('list', { name: 'Live subscribers strip' })
    await strip.waitFor()
    assert.equal(await strip.getByRole('listitem').count(), 3)

    // Ensure items sit in a horizontal row (identical top y offsets)
    const itemRects = await strip.getByRole('listitem').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect()
        return { top: Math.round(r.top), left: Math.round(r.left) }
      }),
    )
    assert.equal(itemRects[0].top, itemRects[1].top, 'Live subscribers must render in a single horizontal row')
    assert.ok(itemRects[1].left > itemRects[0].left, 'Second live subscriber must sit to the right of first')

    // Filter live subscribers using category dropdown + search input
    await page.getByLabel('Filter live subscribers by category').selectOption('Dance')
    assert.equal(await strip.getByRole('listitem').count(), 1)
    assert.ok(await strip.getByText('Tunde Bello').isVisible())

    await page.getByLabel('Filter live subscribers by category').selectOption('All')
    await page.getByPlaceholder('Search live subscribers…').fill('Zara')
    assert.equal(await strip.getByRole('listitem').count(), 1)
    assert.ok(await strip.getByText('Zara Mensah').isVisible())
    await page.getByPlaceholder('Search live subscribers…').fill('')
    assert.equal(await strip.getByRole('listitem').count(), 3)

    // 3 rectangular boxes exist
    await page.getByRole('button', { name: /Live broadcast/i }).waitFor()
    await page.getByRole('button', { name: /Stage competitions/i }).waitFor()
    await page.getByRole('button', { name: /Gallery/i }).waitFor()

    if (width === 1280) {
      await page.screenshot({ path: 'test-results/live-hub-desktop.png', fullPage: true })
    } else {
      await page.screenshot({ path: 'test-results/live-hub-mobile.png', fullPage: true })
    }

    // 1B + 1D: Live broadcast popup, no banned filters, closes via X and via Back button
    await page.getByRole('button', { name: /Live broadcast/i }).click()
    const broadcastDialog = page.getByRole('dialog', { name: 'Live broadcast' })
    await broadcastDialog.waitFor()
    const broadcastText = await broadcastDialog.innerText()
    for (const banned of [
      'LIVE NOW',
      'All active',
      '7-Day Replays',
      '60s Bento Clips',
      'Filter by category',
      'All categories',
      'No Talent is broadcasting LIVE NOW.',
    ]) {
      assert.equal(broadcastText.includes(banned), false, `Live broadcast must not contain "${banned}"`)
    }
    if (width === 1280) {
      await page.screenshot({ path: 'test-results/live-broadcast-popup.png' })
    }
    await broadcastDialog.getByRole('button', { name: 'Close Live broadcast' }).click()
    await broadcastDialog.waitFor({ state: 'detached' })

    // Re-open Live broadcast and close using browser/device Back navigation
    await page.getByRole('button', { name: /Live broadcast/i }).click()
    await broadcastDialog.waitFor()
    await page.goBack()
    await broadcastDialog.waitFor({ state: 'detached' })

    // 1A + 1B: Gallery popup (7-Day Replays, 60s Bento Clips, All Sessions)
    await page.getByRole('button', { name: /Gallery/i }).click()
    const galleryDialog = page.getByRole('dialog', { name: 'Gallery' })
    await galleryDialog.waitFor()
    await galleryDialog.getByRole('tab', { name: '7-Day Replays' }).waitFor()
    await galleryDialog.getByRole('tab', { name: '60s Bento Clips' }).click()
    await galleryDialog.getByText('60s Vocal Warmup Highlight').waitFor()
    await galleryDialog.getByRole('tab', { name: 'All Sessions' }).click()
    await galleryDialog.getByText('Evening Percussion Replay').waitFor()
    await galleryDialog.getByRole('button', { name: 'Close Gallery' }).click()
    await galleryDialog.waitFor({ state: 'detached' })

    // 1B + 1C: Stage competitions popup -> Game challenge -> Create challenge -> New stage challenge
    await page.getByRole('button', { name: /Stage competitions/i }).click()
    const stageDialog = page.getByRole('dialog', { name: 'Stage challenge' })
    await stageDialog.waitFor()
    const stageText = await stageDialog.innerText()
    assert.equal(stageText.includes('Host a Stage competition'), false, 'Old Host heading must be renamed')
    assert.equal(stageText.includes('My Vault & Hall of Fame'), false, 'Vault link must be removed from Stage page')
    assert.ok(stageText.includes('New stage challenge'), 'Must show New stage challenge')
    assert.equal(await stageDialog.getByRole('searchbox').count(), 0, 'Stage Challenge must not show a search input')
    await stageDialog.getByRole('button', { name: /Create challenge/i }).waitFor()
    await stageDialog.getByRole('button', { name: /Game challenge/i }).click()
    const gamesDialog = page.getByRole('dialog', { name: 'Game challenge' })
    await gamesDialog.waitFor()
    assert.equal(await gamesDialog.getByText('My Vault & Hall of Fame').count(), 0)
    await page.goBack()
    await stageDialog.waitFor()
    await stageDialog.getByRole('button', { name: 'Close Stage challenge' }).click()
    await stageDialog.waitFor({ state: 'detached' })

    // 1C: My Vault & Hall of Fame in ChombuTar main menu dropdown
    if (width === 390) {
      await page.getByRole('button', { name: 'Open menu' }).click()
      const drawer = page.locator('#mobile-drawer')
      await drawer.getByRole('button', { name: /Vault & Rankings/i }).click()
      await drawer.getByRole('link', { name: 'My Vault & Hall of Fame' }).waitFor()
      await drawer.getByRole('button', { name: 'Close menu' }).click()
    } else {
      const sidebar = page.locator('#desktop-sidebar')
      await sidebar.getByRole('button', { name: /Vault & Rankings/i }).click()
      await sidebar.getByRole('link', { name: 'My Vault & Hall of Fame' }).waitFor()
    }

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `No horizontal overflow at ${width}px`)
    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log('All Live & Stage restructure UI checks passed at 1280px and 390px.')
} finally {
  await browser?.close()
  await vite.close()
}
