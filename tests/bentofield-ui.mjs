import { chromium } from 'playwright'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'

const vite = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { host: '127.0.0.1', port: 5192, strictPort: true },
})

const PNG_DATA =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAE0lEQVR42mNk+M9Qz0AEYBxVSFQAAQ4EBv/vY9wAAAAASUVORK5CYII='

let browser
try {
  await vite.listen()
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })
  await mkdir('test-results', { recursive: true })

  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 840 } })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))

    const page1Hats = [
      {
        id: 'hat-media-1',
        user_id: 'owner',
        username: 'amara',
        owner_full_name: 'Amara Visuals',
        role: 'talent',
        category: 'Photography & Videography',
        engagement_status: 'Talent',
        engagement_type: 'Sponsorship',
        engagement_niche: 'Campus Documentary Tour',
        hat_title: 'Campus Documentary Tour',
        hat_name: 'Tour Camera Kit',
        motto: 'Stories told in crisp daylight.',
        hat_type: 'Contract',
        lga: 'Yaba',
        country: 'Nigeria',
        currency: 'NGN',
        price_type: 'fixed',
        rate: 150000,
        rate_unit: 'project',
        availability: true,
        feed_visible: true,
        bento_accent: 'forest',
        showroom_template: 'minimal',
        bento_mode: 'standard',
        likes: 4,
        liked_by_me: false,
        my_reaction: null,
        reaction_counts: { like: 2, love: 2, total: 4 },
        media: [{ id: 'm1', url: PNG_DATA, public_id: 'img-1', type: 'image', screening_status: 'passed' }],
      },
      {
        id: 'hat-text-2',
        user_id: 'owner-2',
        username: 'studio2',
        owner_full_name: 'Studio Two',
        role: 'client',
        category: 'Design',
        engagement_status: 'Client',
        engagement_type: 'Paid Booking',
        engagement_niche: 'Brand Identity Refresh',
        hat_title: 'Brand Identity Refresh',
        hat_name: 'Logo & Guidelines',
        motto: 'Clean marks built to last.',
        hat_type: 'Freelance',
        lga: 'Wuse',
        country: 'Nigeria',
        currency: 'NGN',
        price_type: 'range',
        price_min: 50000,
        price_max: 120000,
        rate_unit: 'project',
        availability: true,
        feed_visible: true,
        bento_accent: 'coral',
        showroom_template: 'minimal',
        bento_mode: 'standard',
        likes: 1,
        liked_by_me: false,
        my_reaction: null,
        media: [],
      },
    ]

    const page2Hats = [
      {
        id: 'hat-page2-3',
        user_id: 'owner-3',
        username: 'audio3',
        owner_full_name: 'Audio Three',
        role: 'talent',
        category: 'Music & Audio',
        engagement_status: 'Talent',
        engagement_type: 'Collaboration',
        engagement_niche: 'Live Acoustic Mastering',
        hat_title: 'Live Acoustic Mastering',
        hat_name: 'Acoustic Master Pack',
        motto: 'Warm analog stems.',
        hat_type: 'Contract',
        lga: 'Ikeja',
        country: 'Nigeria',
        currency: 'NGN',
        price_type: 'fixed',
        rate: 30000,
        rate_unit: 'session',
        availability: true,
        feed_visible: true,
        bento_accent: 'electric',
        showroom_template: 'minimal',
        bento_mode: 'standard',
        likes: 0,
        liked_by_me: false,
        my_reaction: null,
        media: [],
      },
    ]

    let page2Requested = false
    await page.route('**/api/**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const respond = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

      if (url.pathname === '/api/auth') {
        return respond({ user: { id: 'owner', username: 'amara', full_name: 'Amara Visuals', role: 'dual' }, notifications: [] })
      }
      if (url.pathname === '/api/hats' && req.method() === 'GET') {
        if (url.searchParams.get('user_id') === 'owner') {
          return respond({ hats: [page1Hats[0]], nextCursor: null })
        }
        if (url.searchParams.get('feed') === '1') {
          if (url.searchParams.get('cursor') === 'cursor-p2') {
            page2Requested = true
            return respond({ hats: page2Hats, nextCursor: null })
          }
          return respond({ hats: page1Hats, nextCursor: 'cursor-p2' })
        }
        return respond({ hats: [] })
      }
      if (url.pathname.startsWith('/api/hats/') && req.method() === 'PATCH') {
        const id = url.pathname.split('/').pop()
        const body = req.postDataJSON()
        const target = [...page1Hats, ...page2Hats].find((h) => h.id === id)
        if (!target) return respond({ error: 'Not found' }, 404)
        if (body.action === 'set_card_purpose') {
          target.card_purpose = body.card_purpose ? body.card_purpose.trim() : null
          return respond({ hat: { id, card_purpose: target.card_purpose } })
        }
        if (body.action === 'like') {
          const chosen = body.reaction || 'like'
          if (!target.liked_by_me) {
            target.liked_by_me = true
            target.my_reaction = chosen
            target.likes += 1
          } else if (!body.reaction || target.my_reaction === chosen) {
            target.liked_by_me = false
            target.my_reaction = null
            target.likes = Math.max(0, target.likes - 1)
          } else {
            target.my_reaction = chosen
          }
          return respond({
            hat: {
              id,
              liked_by_me: target.liked_by_me,
              my_reaction: target.my_reaction,
              likes: target.likes,
              reaction_counts: { [target.my_reaction || 'like']: target.likes, total: target.likes },
            },
          })
        }
      }
      return respond({ hats: [], items: [], notifications: [] })
    })

    await page.goto('http://127.0.0.1:5192/bento')
    await page.getByRole('heading', { name: 'Bentofield' }).waitFor()
    const mediaCard = page.locator('#bento-hat-hat-media-1')
    const textCard = page.locator('#bento-hat-hat-text-2')
    await mediaCard.waitFor()
    await textCard.waitFor()

    // 1. Mobile edge-to-edge & zero horizontal overflow
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    if (width <= 390) {
      const cardBox = await mediaCard.boundingBox()
      assert.ok(Math.abs(cardBox.width - width) <= 2, `Expected mobile full width ~${width}, got ${cardBox.width}`)
    }

    // 2. Title "Bentofield" & search box stay locked while scrolling, and infinite scroll loads page 2
    const titleBoxBefore = await page.getByRole('heading', { name: 'Bentofield' }).boundingBox()
    const searchBoxBefore = await page.getByRole('textbox', { name: 'Search BentoField talents and client Hats' }).boundingBox()
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.locator('#bento-hat-hat-page2-3').waitFor()
    assert.equal(page2Requested, true, 'Infinite scroll must fetch cursor page 2')
    const titleBoxAfter = await page.getByRole('heading', { name: 'Bentofield' }).boundingBox()
    const searchBoxAfter = await page.getByRole('textbox', { name: 'Search BentoField talents and client Hats' }).boundingBox()
    assert.ok(Math.abs(titleBoxAfter.y - titleBoxBefore.y) <= 2, 'Bentofield title must stay locked')
    assert.ok(Math.abs(searchBoxAfter.y - searchBoxBefore.y) <= 2, 'Bentofield search must stay locked')

    // Scroll back up to inspect card details cleanly
    await page.evaluate(() => window.scrollTo(0, 0))

    // 3. Rectangular unified frame & bento-accent horizontal dividers ONLY on card with media
    assert.equal(await mediaCard.locator('[data-testid="bento-unified-frame"]').count(), 1)
    assert.equal(await mediaCard.locator('[data-bento-accent-separator]').count(), 2)
    const sepBg = await mediaCard.locator('[data-bento-accent-separator="top"]').evaluate((el) => getComputedStyle(el).backgroundColor)
    assert.equal(sepBg, 'rgb(33, 118, 76)', 'Forest bento_accent (#21764C) should color horizontal media dividers')
    assert.equal(await textCard.locator('[data-bento-accent-separator]').count(), 0)
    assert.equal(await textCard.locator('img').count(), 0, 'No blank media slot when Hat has no media')

    // 4. Tagline appears inside the same box with real name and username
    const identityBoxHasTagline = await mediaCard.locator('[data-testid="bento-identity-tagline"]').evaluate((el) => {
      const box = el.parentElement
      return box.innerText.includes('Amara Visuals') && box.innerText.includes('^amara') && box.innerText.includes('Stories told in crisp daylight.')
    })
    assert.equal(identityBoxHasTagline, true, 'Tagline must sit in the same box with real name and username')

    // 5. Purpose title appears before Hat name, bigger & bolder
    const titleCheck = await mediaCard.evaluate((card) => {
      const purpose = card.querySelector('[data-testid="bento-purpose-title"]')
      const hatLabel = [...card.querySelectorAll('span')].find((s) => s.textContent === 'Hats:')
      const pStyle = getComputedStyle(purpose)
      const hStyle = getComputedStyle(hatLabel.nextElementSibling)
      return {
        text: purpose.textContent,
        comesBefore: Boolean(purpose.compareDocumentPosition(hatLabel) & Node.DOCUMENT_POSITION_FOLLOWING),
        bigger: parseFloat(pStyle.fontSize) > parseFloat(hStyle.fontSize),
        bolder: Number(pStyle.fontWeight) > Number(hStyle.fontWeight),
      }
    })
    assert.equal(titleCheck.text, 'Sponsorship for Campus Documentary Tour')
    assert.equal(titleCheck.comesBefore, true)
    assert.equal(titleCheck.bigger, true)
    assert.equal(titleCheck.bolder, true)

    // 6. Public Bentofield hides permanent counts; click toggles color + transient stat, second click restores
    assert.equal(await mediaCard.locator('[data-testid="private-reaction-stats"]').count(), 0)
    const likeBtn = mediaCard.getByRole('button', { name: 'Like', exact: true })
    assert.ok(!(await likeBtn.innerText()).includes('4'), 'Permanent reaction count must not show on Bentofield')
    const initialBg = await likeBtn.evaluate((el) => getComputedStyle(el).backgroundColor)

    await likeBtn.click()
    await mediaCard.locator('[data-testid="transient-reaction-stat"]').waitFor()
    const activeBg = await mediaCard.getByRole('button', { name: 'Unlike', exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor)
    assert.notEqual(activeBg, initialBg, 'Button color must change after click')

    // Emoji picker works too
    await mediaCard.getByRole('button', { name: 'Love or emoji reactions' }).click()
    await mediaCard.getByRole('button', { name: 'Love', exact: true }).click()
    await mediaCard.locator('[data-testid="transient-reaction-stat"]').waitFor()
    const loveBtn = mediaCard.getByRole('button', { name: 'Unlike', exact: true })
    assert.ok((await loveBtn.innerText()).includes('Love'))
    await loveBtn.click()
    await mediaCard.getByRole('button', { name: 'Like', exact: true }).waitFor()
    await page.waitForFunction(
      (expected) => {
        const btn = document.querySelector('#bento-hat-hat-media-1 button[aria-label="Like"]')
        return btn && getComputedStyle(btn).backgroundColor === expected
      },
      initialBg,
      { timeout: 3000 },
    )
    await mediaCard.locator('[data-testid="transient-reaction-stat"]').waitFor({ state: 'detached', timeout: 4000 })

    await page.screenshot({ path: `test-results/bentofield-${width}.png` })

    // 7. My Hats shows private reaction statistics permanently and allows editing card purpose
    await page.goto('http://127.0.0.1:5192/my-hats')
    const myCard = page.locator('#bento-hat-hat-media-1')
    await myCard.waitFor()
    const stats = myCard.locator('[data-testid="private-reaction-stats"]')
    await stats.waitFor()
    assert.ok((await stats.innerText()).includes('4 reactions (private)'))

    await page.getByRole('button', { name: 'Edit card title for Tour Camera Kit' }).click()
    await page.getByLabel('Card title / purpose').fill('Back Our 2026 Campus Film Tour')
    await page.getByRole('button', { name: 'Save title' }).click()
    await myCard.getByRole('heading', { name: 'Back Our 2026 Campus Film Tour' }).waitFor()

    await page.screenshot({ path: `test-results/my-hats-purpose-${width}.png` })
    assert.deepEqual(errors, [])
    await context.close()
  }

  console.log('Bentofield UI & My Hats tests passed across 320px, 390px, and 1280px.')
} finally {
  await browser?.close()
  await vite.close()
}
