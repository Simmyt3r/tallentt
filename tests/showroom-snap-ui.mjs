import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const port = 5196
const vite = await createServer({ root, server: { host: '127.0.0.1', port, strictPort: true, proxy: {} } })
let browser
await mkdir('test-results', { recursive: true })
const videoPath = 'test-results/showroom-manual-play.mp4'
execFileSync('ffmpeg', [
  '-nostdin', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=#0A13E6:s=480x720:r=24:d=2',
  '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath,
])
const clip = await readFile(videoPath)
const owner = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'studio',
  fullName: 'Studio Artist',
  role: 'talent',
  isAdmin: false,
}

const makePosts = () => [
  {
    id: '22222222-2222-4222-8222-222222222221',
    user_id: owner.id,
    username: 'studio',
    owner_full_name: 'Studio Artist',
    role: 'talent',
    engagement_type: 'Paid Booking',
    engagement_niche: 'Event Videography',
    hat_title: 'Event videographer',
    hat_name: 'Cinema Event Kit',
    motto: 'TAGLINE_MUST_NOT_APPEAR_ON_SHOWROOM',
    card_purpose: null,
    category: 'Film',
    likes: 1,
    views: 3,
    active: true,
    availability: true,
    bento_accent: 'forest',
    media: [{ type: 'video', url: '/showroom-clip.mp4', caption: 'Professional event videography' }],
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    user_id: '99999999-9999-4999-8999-999999999999',
    username: 'creative',
    owner_full_name: 'Creative Artist',
    role: 'talent',
    engagement_type: 'Sponsorship',
    engagement_niche: 'Editorial Portrait Series',
    hat_title: 'Studio photography',
    hat_name: 'Portrait Session',
    motto: 'SECOND_TAGLINE_MUST_BE_HIDDEN',
    card_purpose: null,
    category: 'Photography',
    likes: 2,
    views: 5,
    active: true,
    availability: true,
    bento_accent: 'electric',
    media: [{ type: 'image', url: '/showroom-photo.svg', caption: 'Studio photography' }],
  },
]

try {
  await vite.listen()
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })

  for (const width of [320, 390, 1280]) {
    const posts = makePosts()
    const context = await browser.newContext({ viewport: { width, height: 850 } })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))

    await page.route('https://js.paystack.co/v1/inline.js', (route) =>
      route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* offline */' }),
    )
    await page.route('**/showroom-clip.mp4', (route) =>
      route.fulfill({ status: 200, contentType: 'video/mp4', body: clip, headers: { 'access-control-allow-origin': '*' } }),
    )
    await page.route('**/showroom-photo.svg', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="700"><rect width="500" height="700" fill="#F7F3EB"/><rect x="30" y="30" width="440" height="640" rx="30" fill="#0A13E6"/></svg>',
      }),
    )
    await page.route('**/api/**', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const send = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
      if (url.pathname === '/api/auth') return send({ user: owner })
      if (url.pathname === '/api/hats' && req.method() === 'GET') {
        if (url.searchParams.get('user_id') === owner.id) {
          return send({ hats: [posts[0]], nextCursor: null })
        }
        return send({ hats: posts, nextCursor: null })
      }
      if (url.pathname === `/api/hats/${posts[0].id}` && req.method() === 'PATCH') {
        const body = req.postDataJSON()
        if (body.action === 'set_card_purpose') {
          posts[0].card_purpose = body.card_purpose ? body.card_purpose.trim() : null
          return send({ hat: { id: posts[0].id, card_purpose: posts[0].card_purpose } })
        }
      }
      if (url.pathname === `/api/hats/${posts[0].id}` && req.method() === 'GET') {
        return send({
          hat: posts[0],
          owner: { handle: owner.username, location: 'Lagos', statement: 'Director', joined_at: '2024-01-01', contact_unlocked: false },
          performance: { orbit: { score: 85, factors: [] }, completed_jobs: 3, successful_hires: 2, open_disputes: 0, active_hats: 1 },
          job: { type: 'Contract', location: 'Lagos', reference: posts[0].id, is_open: true, bookings: 3, active_bookings: 1 },
          tagline: posts[0].motto,
        })
      }
      if (url.pathname === '/api/showroom') {
        if (url.searchParams.get('action') === 'likers') {
          assert.equal(url.searchParams.get('post_id'), posts[0].id)
          return send({ people: [{ username: 'fan', name: 'Fan Person', avatarUrl: null }], nextPage: null })
        }
        return send({ hats: posts, galleryPosts: [], nextCursor: null, categories: [] })
      }
      if (url.pathname === '/api/escrows') return send({ conversations: [], nextCursor: null, counts: {} })
      return send({ hats: [], items: [], notifications: [], count: 0 })
    })

    await page.goto('http://127.0.0.1:' + port + '/showroom', { waitUntil: 'domcontentloaded' })
    const feed = page.getByRole('region', { name: 'Showroom posts' })
    await feed.waitFor({ timeout: 30000 })

    const first = page.locator('[data-post-key]').first()
    await first.waitFor()

    // 1. Hits & Vibes resolution: mobile edge-to-edge full width; desktop <= 660px centered; zero overflow
    const layoutMetrics = await page.evaluate(() => {
      const card = document.querySelector('.sr-post')
      const rect = card.getBoundingClientRect()
      return {
        width: rect.width,
        left: rect.left,
        right: rect.right,
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        snapType: getComputedStyle(document.documentElement).scrollSnapType,
      }
    })
    assert.equal(layoutMetrics.scrollWidth <= layoutMetrics.innerWidth, true, 'No horizontal overflow on Showroom')
    assert.notEqual(layoutMetrics.snapType, 'y mandatory', 'Showroom must not force snap-type scrolling')
    if (width <= 390) {
      assert.ok(
        Math.abs(layoutMetrics.width - width) <= 2,
        `Expected mobile full-width card ~${width}, got ${layoutMetrics.width}`,
      )
    } else {
      assert.ok(layoutMetrics.width <= 662, `Desktop Showroom card must stay in ~660px column, got ${layoutMetrics.width}`)
    }

    // 2. Tagline removed & auto-crafted title rendered
    const firstText = await first.innerText()
    assert.equal(firstText.includes('TAGLINE_MUST_NOT_APPEAR_ON_SHOWROOM'), false, 'Tagline must not appear on Showroom')
    assert.equal(await first.getByTestId('showroom-post-title').innerText(), 'Book Event Videography')

    // 3. Video stays manual & non-looping
    const video = first.locator('video')
    await video.waitFor()
    assert.equal(await video.evaluate((el) => el.paused), true, 'Video must not autoplay on arrival')
    assert.equal(await video.evaluate((el) => el.loop), false, 'Video must not loop automatically')

    // 4. Owner Liked-by viewer still works
    await first.getByRole('button', { name: 'See who liked your Showroom post' }).click()
    const likers = page.getByRole('dialog', { name: 'People who liked your Showroom post' })
    await likers.getByRole('link', { name: /Fan Person/ }).waitFor()
    await likers.getByRole('button', { name: 'Close likes list' }).click()
    await likers.waitFor({ state: 'detached' })

    // 5. Locked header & search + smooth continuous scrolling that can stop HALFWAY mid-post
    const headerBefore = await page.getByRole('heading', { name: 'Showroom' }).boundingBox()
    const searchBefore = await page.locator('#showroom-search').boundingBox()

    const firstBox = await first.boundingBox()
    const halfOffset = Math.round(firstBox.y + firstBox.height * 0.45)
    await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), halfOffset)
    await page.waitForTimeout(350)
    const midScrollY = await page.evaluate(() => window.scrollY)
    assert.ok(
      Math.abs(midScrollY - halfOffset) <= 8,
      `Smooth continuous scroll should stop halfway mid-post (~${halfOffset}), got ${midScrollY}`,
    )

    const headerAfter = await page.getByRole('heading', { name: 'Showroom' }).boundingBox()
    const searchAfter = await page.locator('#showroom-search').boundingBox()
    assert.ok(Math.abs(headerAfter.y - headerBefore.y) <= 2, 'Showroom title must stay locked while scrolling')
    assert.ok(Math.abs(searchAfter.y - searchBefore.y) <= 2, 'Showroom search must stay locked while scrolling')
    const topNavTop = await page.locator('header').first().evaluate((el) => el.getBoundingClientRect().top)
    assert.ok(Math.abs(topNavTop) <= 2, `Top navbar must stay pinned while scrolling, got top=${topNavTop}`)
    await page.screenshot({ path: `test-results/showroom-continuous-${width}.png`, animations: 'disabled' })

    // Scroll further down to verify infinite laps load cleanly
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
    await page.waitForFunction(() => document.querySelectorAll('[data-post-key]').length >= 4)
    assert.equal(await video.evaluate((el) => el.paused), true, 'Scrolling must never start video playback')

    // 6. Editing card title in My Hats updates the Showroom post title (and detail modal hides tagline)
    await page.goto('http://127.0.0.1:' + port + '/my-hats')
    await page.getByRole('button', { name: 'Edit card title for Cinema Event Kit' }).click()
    await page.getByLabel('Card title / purpose').fill('Live Concert & Event Filmmaking')
    await page.getByRole('button', { name: 'Save title' }).click()
    await page.getByText('Live Concert & Event Filmmaking').first().waitFor()

    await page.goto('http://127.0.0.1:' + port + '/showroom')
    await feed.waitFor()
    assert.equal(
      await page.locator('[data-post-key]').first().getByTestId('showroom-post-title').innerText(),
      'Live Concert & Event Filmmaking',
    )

    // Open Detail Modal and confirm editable title shows & tagline is hidden
    await page.locator('[data-post-key]').first().getByRole('button', { name: 'View post by Studio Artist' }).click()
    const detailDialog = page.getByRole('dialog')
    await detailDialog.waitFor()
    assert.equal(await detailDialog.getByTestId('showroom-detail-title').innerText(), 'Live Concert & Event Filmmaking')
    const detailText = await detailDialog.innerText()
    assert.equal(detailText.includes('TAGLINE_MUST_NOT_APPEAR_ON_SHOWROOM'), false, 'Tagline must not appear in Showroom detail modal')
    await detailDialog.getByRole('button', { name: 'Close' }).click()

    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log('Showroom continuous scroll, Hits & Vibes resolution, editable titles and tagline removal passed across 320px, 390px, and 1280px')
} finally {
  await browser?.close()
  await vite.close()
}
