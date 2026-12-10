import { chromium } from 'playwright'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'

const vite = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { host: '127.0.0.1', port: 5185, strictPort: true },
})

let browser
try {
  await vite.listen()
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })
  await mkdir('test-results', { recursive: true })

  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    page.setDefaultTimeout(15000)

    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))

    const submissions = []
    let savedHat = null

    await page.route('**/api/**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const respond = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

      if (url.pathname === '/api/auth') {
        return respond({ user: { id: 'owner', username: 'studio', full_name: 'Studio Owner', role: 'dual' } })
      }
      if (url.pathname === '/api/hats' && req.method() === 'POST') {
        const body = req.postDataJSON()
        submissions.push(body)
        savedHat = { ...body, id: 'hat-eng-1', user_id: 'owner', username: 'studio', active: true, availability: true, feed_visible: true, media: [] }
        return respond({ hat: savedHat }, 201)
      }
      if (url.pathname === '/api/hats/hat-eng-1' && req.method() === 'GET') {
        if (url.searchParams.get('include') === 'owner' && savedHat) {
          return respond({
            id: savedHat.id,
            title: savedHat.hat_title,
            description: savedHat.job_requirements,
            tagline: savedHat.motto,
            job_requirements: savedHat.job_requirements,
            hat_type: savedHat.hat_type,
            delivery_mode: savedHat.delivery_mode,
            category: savedHat.category,
            hiring_duration: savedHat.hiring_duration,
            media: [],
            tags: [],
            budget: { type: 'fixed', currency: 'NGN', amount: savedHat.rate, unit: savedHat.rate_unit, negotiable: false },
            location: `${savedHat.lga}, ${savedHat.country}`,
            created_at: new Date().toISOString(),
            owner: { id: 'owner', name: 'Studio Owner', handle: 'studio', role: savedHat.role, is_verified: false },
            job: { type: savedHat.hat_type, duration: savedHat.hiring_duration, is_open: true },
            performance: { active_hats: 1, completed_jobs: 0, successful_hires: 0, open_disputes: 0 },
          })
        }
        return respond({ hat: savedHat })
      }
      if (url.pathname === '/api/hats' && req.method() === 'GET') {
        if (url.searchParams.has('categories')) {
          return respond({ categories: [{ name: 'Photography & Videography' }] })
        }
        return respond({ hats: savedHat ? [savedHat] : [] })
      }
      return respond({ hats: [], suggestions: [] })
    })

    await page.goto('http://127.0.0.1:5185/create')
    const section = page.locator('#hat-section-engagement')
    await section.waitFor()

    const statusSelect = page.locator('#hat-engagement-status')
    const typeSelect = page.locator('#hat-engagement-type')
    const nicheInput = page.locator('#hat-engagement-niche')

    // (1) No search bar, (2) borderless sections, (3) single Preview button at bottom
    assert.equal(await page.locator('main input[type="search"], main [placeholder*="Search ChombuTar"]').count(), 0)
    assert.equal(await page.locator('main header button[aria-label*="Search" i]').count(), 0)
    const sectionBorders = await page.locator('form section').evaluateAll((els) =>
      els.map((el) => {
        const s = getComputedStyle(el)
        return { id: el.id, borders: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth] }
      }),
    )
    assert.ok(sectionBorders.length >= 7)
    for (const item of sectionBorders) {
      assert.deepEqual(item.borders, ['0px', '0px', '0px', '0px'], `Section ${item.id} must not have a border outline`)
    }

    // (4) Removed #hat-title ("What service are you available for?"), (5) Removed "What is this Hat for?"
    assert.equal(await page.locator('#hat-title').count(), 0, 'What service are you available for? input must be removed')
    assert.equal(await page.getByText(/What service are you available for\?|Who are you looking for\?|What is this Hat for\?/i).count(), 0)
    assert.equal(await page.locator('input[name="hat-role"]').count(), 0, 'Duplicate role radio cards must be removed')

    // (8) Hidden "When Chombutar comes in", (9) Section titled "Engagement" containing "Mode" (#hat-type)
    assert.equal(await page.locator('#hat-engagement-chombutar-stage').count(), 0)
    assert.equal(await page.getByText(/When Chombutar comes in/i).count(), 0)
    assert.equal(await page.locator('#hat-section-engagement-title').innerText(), 'Engagement')
    assert.equal(await section.locator('#hat-type').count(), 1, 'Mode select must live inside Engagement section')
    assert.equal(await section.locator('label[for="hat-type"]').innerText(), 'Mode')
    assert.equal(await page.locator('#hat-section-basic #hat-type').count(), 0, 'Hat type must not remain in Basic information')

    // (7) Media syncs with Engagement Type and sits at the end of the form; (11-12) duplicate fields removed
    assert.equal(await page.locator('#hat-engagement-field-whats_included, #hat-engagement-field-delivery_time, #hat-engagement-field-availability').count(), 0)
    const sectionOrder = await page.locator('form section').evaluateAll((els) => els.map((el) => el.id))
    assert.deepEqual(sectionOrder, [
      'hat-section-basic',
      'hat-section-engagement',
      'hat-section-pricing',
      'hat-section-availability',
      'hat-section-location',
      'hat-section-availability-status',
      'hat-section-media',
      'hat-section-feed',
    ])
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Required/)
    assert.equal(await page.getByText('Optional').count(), 0, 'No visible field should be labeled Optional on default Paid Booking')
    await typeSelect.selectOption('Sponsorship')
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Optional/)
    await typeSelect.selectOption('Paid Booking')
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Required/)

    // (13) Sync Mode (#hat-type) with Schedule (#hat-section-availability)
    const scheduleFieldset = page.locator('#hat-section-availability fieldset')
    assert.equal(await scheduleFieldset.isDisabled(), false)
    for (const inactiveMode of ['Full-time', 'Contract', 'One-Off']) {
      await page.locator('#hat-type').selectOption(inactiveMode)
      assert.equal(await scheduleFieldset.isDisabled(), true, `Schedule should be inactive for ${inactiveMode}`)
      assert.match(await page.locator('#hat-section-availability').innerText(), new RegExp(`Schedule is inactive for ${inactiveMode} mode`))
    }
    for (const activeMode of ['Part-time', 'Freelance']) {
      await page.locator('#hat-type').selectOption(activeMode)
      assert.equal(await scheduleFieldset.isDisabled(), false, `Schedule should be active for ${activeMode}`)
    }

    // (14) Preview & Publish action bar stays permanently locked at viewport bottom regardless of scroll
    const checkActionBarLocked = async () => {
      const box = await page.locator('#hat-form-actions').evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return { position: style.position, bottom: Math.round(window.innerHeight - rect.bottom) }
      })
      assert.equal(box.position, 'fixed')
      assert.equal(box.bottom, width < 768 ? 60 : 0)
    }
    await checkActionBarLocked()
    await page.evaluate(() => window.scrollTo(0, 600))
    await checkActionBarLocked()
    await page.evaluate(() => window.scrollTo(0, 0))

    // Single bottom Preview button & Preview omits blank media box when no media uploaded
    const previewButtons = page.locator('main button:has-text("Preview")')
    assert.equal(await previewButtons.count(), 1)
    await previewButtons.first().click()
    const previewDialog = page.getByRole('dialog', { name: 'Preview' })
    await previewDialog.waitFor()
    assert.equal(await previewDialog.getByText(/No media yet/i).count(), 0, 'HatPreview must not render blank media box')
    await page.getByRole('button', { name: 'Close preview' }).click()
    await previewDialog.waitFor({ state: 'detached' })

    // Default Talent state & Paid Booking fields
    assert.equal(await statusSelect.inputValue(), 'Talent')
    assert.equal(await statusSelect.isDisabled(), false)
    assert.equal(await typeSelect.inputValue(), 'Paid Booking')
    assert.equal(await nicheInput.inputValue(), '')
    assert.equal(await page.locator('#hat-engagement-niche-heading').innerText(), 'Describe your niche')
    assert.equal(await page.locator('label[for="hat-requirements"]').innerText(), 'About this service')
    assert.equal(await page.locator('label[for="hat-amount"]').innerText(), 'Your price')
    assert.equal(await page.locator('label[for="hat-rate-unit"]').innerText(), 'Rate unit')

    // Mandatory validation catches empty required fields (including tagline, requirements, niche, engagement fields, city)
    await page.getByRole('button', { name: 'Publish Hat', exact: true }).click()
    const errorSummary = page.locator('form [role="alert"]').first()
    await errorSummary.waitFor()
    const summaryText = await errorSummary.innerText()
    for (const label of ['Name', 'Category', 'Tagline', 'About this service', 'Niche', 'Engagement details', 'Media', 'Price', 'How this will work', 'Location']) {
      assert.ok(summaryText.includes(label), `Missing mandatory error summary for ${label}: ${summaryText}`)
    }

    // Switching Card Status / Type to Client syncs entire form, moves Hiring duration into Engagement, clears niche + fields
    await nicheInput.fill('Drone Wedding Videography')
    await statusSelect.selectOption('Client')
    assert.equal(await statusSelect.inputValue(), 'Client')
    assert.equal(await page.locator('#hat-engagement-niche-heading').innerText(), 'Describe the niche you need')
    assert.equal(await nicheInput.inputValue(), '')
    assert.equal(await section.locator('#hat-hiring-duration').count(), 1, 'Client Hiring duration belongs inside Engagement')
    assert.equal(await page.locator('label[for="hat-requirements"]').innerText(), 'Job requirements')
    assert.equal(await page.locator('label[for="hat-amount"]').innerText(), 'Your budget')
    assert.equal(await page.locator('label[for="hat-rate-unit"]').innerText(), 'Pay unit')
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Optional/)

    // Switching Type to Sponsorship clears Paid Booking fields and renders Sponsorship fields
    await typeSelect.selectOption('Sponsorship')
    for (const oldKey of ['job_description', 'deadline', 'location_remote']) {
      assert.equal(await page.locator(`#hat-engagement-field-${oldKey}`).count(), 0)
    }
    for (const spKey of ['budget', 'exposure_wanted', 'duration', 'brand_company']) {
      await page.locator(`#hat-engagement-field-${spKey}`).waitFor()
      assert.equal(await page.locator(`#hat-engagement-field-${spKey}`).inputValue(), '')
    }

    // Peer-only Collaboration works and re-selecting active type highlights without duplicating
    await typeSelect.selectOption('Collaboration')
    assert.match(await page.locator('#hat-engagement-instruction').innerText(), /Collaboration is peer-only: Client with Client\./)
    await typeSelect.dispatchEvent('change')
    assert.equal(await page.locator('#hat-engagement-fields-panel').count(), 1)
    assert.equal(await page.locator('#hat-engagement-fields-panel').getAttribute('data-highlighted'), 'true')

    // Language audit inside Engagement section
    const sectionAudit = await section.evaluate((el) => ({
      text: el.innerText || '',
      placeholders: [...el.querySelectorAll('input, textarea')].map((i) => i.placeholder || '').join(' '),
    }))
    const forbiddenUi = /\bfee\s*%|\bsplit\b|\bcut\b|%|skill/i
    assert.ok(!forbiddenUi.test(sectionAudit.text))
    assert.ok(!forbiddenUi.test(sectionAudit.placeholders))

    // Visual screenshots of redesigned Create Hat form
    await page.locator('main header').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `test-results/create-hat-top-${width}.png` })
    await section.scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.screenshot({ path: `test-results/engagement-types-${width}.png` })

    // Complete all mandatory fields on Talent Sponsorship (zero media required!) and publish
    await statusSelect.selectOption('Talent')
    await typeSelect.selectOption('Sponsorship')
    await page.locator('#hat-name').fill('Tour Doc')
    await page.locator('#hat-category').fill('Photography & Videography')
    await page.locator('#hat-description').fill('Live campus documentary tour')
    await page.locator('#hat-requirements').fill('Full three-campus documentary production and live screening coverage.')
    await nicheInput.fill('Documentary Touring Series')
    await page.locator('#hat-engagement-field-amount_needed').fill('150000')
    await page.locator('#hat-engagement-field-why_needed').fill('Tour camera & sound crew')
    await page.locator('#hat-engagement-field-sponsor_gets').fill('Opening credits logo')
    await page.locator('#hat-engagement-field-duration').fill('6 weeks')
    await page.locator('#hat-amount').fill('150000')
    await page.locator('label').filter({ has: page.locator('input[name="hat-delivery"][value="Remote"]') }).click()
    await page.locator('#hat-city').fill('Yaba, Lagos')

    await page.getByRole('button', { name: 'Publish Hat', exact: true }).click()
    await page.waitForURL('**/my-hats')
    assert.equal(submissions.at(-1).role, 'talent')
    assert.equal(submissions.at(-1).hat_title, 'Documentary Touring Series')
    assert.equal(submissions.at(-1).engagement_status, 'Talent')
    assert.equal(submissions.at(-1).engagement_type, 'Sponsorship')
    assert.deepEqual(submissions.at(-1).media, [])

    // Verify Bentofield card + Detail Modal render with ZERO blank media box for a no-media Hat
    await page.goto('http://127.0.0.1:5185/bento')
    await page.getByText('Tour Doc', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'View/Book' }).first().click()
    const detailModal = page.getByRole('dialog')
    await detailModal.waitFor()
    assert.equal(await detailModal.locator('.modal-media').count(), 0, 'Detail modal must not show blank media box when card has no media')
    assert.equal(await detailModal.getByText(/No portfolio/i).count(), 0)
    await detailModal.getByRole('button', { name: /Close/i }).first().click()

    // Edit hydration check
    await page.goto('http://127.0.0.1:5185/create?edit=hat-eng-1')
    await page.locator('#hat-engagement-niche').waitFor()
    assert.equal(await page.locator('main input[type="search"]').count(), 0)
    assert.equal(await page.locator('main button:has-text("Preview")').count(), 1)
    assert.equal(await page.locator('#hat-engagement-status').inputValue(), 'Talent')
    assert.equal(await page.locator('#hat-engagement-status').isDisabled(), true)
    assert.equal(await page.locator('#hat-engagement-type').inputValue(), 'Sponsorship')
    assert.equal(await page.locator('#hat-engagement-niche').inputValue(), 'Documentary Touring Series')
    assert.equal(await page.locator('#hat-engagement-field-sponsor_gets').inputValue(), 'Opening credits logo')

    assert.deepEqual(errors, [])
    await context.close()
  }

  // Single-role accounts synchronize and lock Card Status / Type
  for (const [accountRole, expectedStatus, expectedHeading] of [
    ['talent', 'Talent', 'Describe your niche'],
    ['client', 'Client', 'Describe the niche you need'],
  ]) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      const respond = (body, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
      if (url.pathname === '/api/auth') {
        return respond({ user: { id: 'owner', username: 'solo', full_name: 'Solo User', role: accountRole } })
      }
      return respond({ hats: [], categories: [{ name: 'Music & Audio' }], suggestions: [] })
    })
    await page.goto('http://127.0.0.1:5185/create')
    await page.locator('#hat-engagement-status').waitFor()
    assert.equal(await page.locator('#hat-engagement-status').inputValue(), expectedStatus)
    assert.equal(await page.locator('#hat-engagement-status').isDisabled(), true)
    assert.equal(await page.locator('#hat-engagement-niche-heading').innerText(), expectedHeading)
    assert.match(await page.locator('#hat-section-engagement').innerText(), new RegExp(`Synced with your ${expectedStatus} mode`))
    await context.close()
  }

  console.log('Engagement UI, mandatory fields, conditional media, and zero-blank-media Bentofield verified on desktop & mobile.')
} finally {
  await browser?.close()
  await vite.close()
}
