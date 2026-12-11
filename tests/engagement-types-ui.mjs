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
        return respond({
          user: {
            id: 'owner',
            username: 'studio',
            full_name: 'Studio Owner',
            country: 'Nigeria',
            role: 'dual',
          },
        })
      }
      if (url.pathname === '/api/hats' && req.method() === 'POST') {
        const body = req.postDataJSON()
        submissions.push(body)
        savedHat = {
          ...body,
          id: 'hat-eng-1',
          user_id: 'owner',
          username: 'studio',
          owner_full_name: 'Studio Owner',
          owner_role: 'dual',
          active: true,
          availability: true,
          feed_visible: true,
          media: [],
        }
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
            location: savedHat.lga,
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
    const basicSection = page.locator('#hat-section-basic')
    const section = page.locator('#hat-section-engagement')
    await section.waitFor()

    const statusSelect = page.locator('#hat-engagement-status')
    const typeSelect = page.locator('#hat-engagement-type')
    const nicheInput = page.locator('#hat-engagement-niche')

    // (1) Basic information: Real name, Username, Country of origin in exact order, followed by Tagline
    const identityOrder = await basicSection.locator('#hat-subscriber-identity dt').evaluateAll((els) =>
      els.map((el) => el.textContent.trim()),
    )
    assert.deepEqual(identityOrder, ['Real name', 'Username', 'Country of origin'])
    assert.equal(await basicSection.locator('#hat-owner-realname').innerText(), 'Studio Owner')
    assert.equal(await basicSection.locator('#hat-owner-username').innerText(), '^studio')
    assert.match(await basicSection.locator('#hat-owner-country').innerText(), /Nigeria/)
    assert.equal(await basicSection.locator('#hat-description').count(), 1)
    assert.equal(await basicSection.locator('#hat-requirements, #hat-name, #hat-category').count(), 0)
    assert.equal(await basicSection.getByText(/Offering|Talent mode|About this service/i).count(), 0)

    // No search bar & borderless sections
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

    // Removed obsolete questions/fields
    assert.equal(await page.locator('#hat-title, #hat-requirements').count(), 0)
    assert.equal(await page.locator('#hat-engagement-field-price_per_project, #hat-engagement-field-price_per_day').count(), 0)
    assert.equal(await page.getByText(/When Chombutar comes in/i).count(), 0)

    // Exact section order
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

    // Exact field order and labels inside Engagement (#hat-section-engagement)
    assert.equal(await page.locator('#hat-section-engagement-title').innerText(), 'Engagement')
    const engagementOrder = await section.evaluate((el) => {
      const ids = ['hat-name', 'hat-engagement-status', 'hat-country', 'hat-city', 'hat-engagement-type', 'hat-engagement-niche', 'hat-category', 'hat-type']
      return [...el.querySelectorAll(ids.map((id) => `#${id}`).join(','))].map((node) => node.id)
    })
    assert.deepEqual(engagementOrder, [
      'hat-name',
      'hat-engagement-status',
      'hat-country',
      'hat-city',
      'hat-engagement-type',
      'hat-engagement-niche',
      'hat-category',
      'hat-type',
    ])
    assert.equal(await section.locator('label[for="hat-name"]').innerText(), 'Name of hat')
    assert.equal(await section.locator('label[for="hat-engagement-status"]').innerText(), 'Hat type')
    assert.equal(await section.locator('label[for="hat-engagement-type"]').innerText(), 'Niche')
    assert.equal(await section.locator('label[for="hat-engagement-niche"]').innerText(), 'Niche description')
    assert.equal(await section.locator('label[for="hat-category"]').innerText(), 'Category')
    assert.equal(await section.locator('label[for="hat-type"]').innerText(), 'Engagement type')

    // Section 5 renamed to "Delivery mode" without Country/City
    assert.equal(await page.locator('#hat-section-location-title').innerText(), 'Delivery mode')
    assert.equal(await page.locator('#hat-section-location #hat-country, #hat-section-location #hat-city').count(), 0)

    // Media syncs with Niche
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Required/)
    await typeSelect.selectOption('Sponsorship')
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Optional/)
    await typeSelect.selectOption('Paid Booking')
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Required/)

    // Pricing sync with Niche & Rate unit sync with Engagement type (#hat-type)
    const pricingFieldset = page.locator('#hat-section-pricing > fieldset')
    const priceModeRadios = page.locator('input[name="hat-price-mode"]')
    assert.equal(await pricingFieldset.isDisabled(), false)
    assert.equal(await priceModeRadios.first().isDisabled(), false)

    await typeSelect.selectOption('Post a Challenge')
    assert.equal(await pricingFieldset.isDisabled(), false, 'Pricing stays active for fixed-only Niche')
    assert.equal(await priceModeRadios.first().isDisabled(), true, 'Price type disabled when Niche is fixed-only')

    await typeSelect.selectOption('Volunteer / Exposure')
    assert.equal(await pricingFieldset.isDisabled(), true, 'Pricing disabled for Volunteer / Exposure')

    await typeSelect.selectOption('Paid Booking')
    assert.equal(await pricingFieldset.isDisabled(), false)
    assert.equal(await priceModeRadios.first().isDisabled(), false)

    await page.locator('#hat-type').selectOption('Full-time')
    const fullTimeUnits = await page.locator('#hat-rate-unit option').evaluateAll((els) => els.map((o) => o.value))
    assert.deepEqual(fullTimeUnits, ['month', 'year'])

    await page.locator('#hat-type').selectOption('One-Off')
    const oneOffUnits = await page.locator('#hat-rate-unit option').evaluateAll((els) => els.map((o) => o.value))
    assert.deepEqual(oneOffUnits, ['hr', 'day', 'custom'])

    // Sync Engagement type (#hat-type) with Schedule (#hat-section-availability)
    const scheduleFieldset = page.locator('#hat-section-availability fieldset')
    for (const inactiveMode of ['Full-time', 'Contract', 'One-Off']) {
      await page.locator('#hat-type').selectOption(inactiveMode)
      assert.equal(await scheduleFieldset.isDisabled(), true, `Schedule should be inactive for ${inactiveMode}`)
      assert.match(await page.locator('#hat-section-availability').innerText(), new RegExp(`Schedule is inactive for ${inactiveMode} engagement type`))
    }
    for (const activeMode of ['Part-time', 'Freelance']) {
      await page.locator('#hat-type').selectOption(activeMode)
      assert.equal(await scheduleFieldset.isDisabled(), false, `Schedule should be active for ${activeMode}`)
    }

    // Bottom bar locked & page stops cleanly after form ends (no excess scroll past form)
    const scrollAudit = await page.evaluate(() => {
      const formRect = document.querySelector('form')?.getBoundingClientRect()
      const maxScrollY = document.documentElement.scrollHeight - window.innerHeight
      window.scrollTo(0, maxScrollY)
      const actionsRect = document.getElementById('hat-form-actions')?.getBoundingClientRect()
      const gapBelowActions = actionsRect ? document.documentElement.scrollHeight - (window.scrollY + actionsRect.bottom) : 0
      return {
        formBottom: formRect ? Math.round(formRect.bottom) : 0,
        gapBelowActions: Math.round(gapBelowActions),
        actionPosition: actionsRect ? getComputedStyle(document.getElementById('hat-form-actions')).position : '',
      }
    })
    assert.equal(scrollAudit.actionPosition, 'fixed')
    assert.ok(scrollAudit.gapBelowActions <= (width < 768 ? 64 : 12), `Excess bottom scroll detected: ${JSON.stringify(scrollAudit)}`)
    await page.evaluate(() => window.scrollTo(0, 0))

    // Single bottom Preview button & Preview omits Country of origin & blank media box
    const previewButtons = page.locator('main button:has-text("Preview")')
    assert.equal(await previewButtons.count(), 1)
    await page.locator('#hat-city').fill('Yaba, Lagos')
    await previewButtons.first().click()
    const previewDialog = page.getByRole('dialog', { name: 'Preview' })
    await previewDialog.waitFor()
    assert.equal(await previewDialog.getByText(/No media yet/i).count(), 0)
    assert.equal(await previewDialog.getByText('Nigeria').count(), 0, 'Country of origin must not appear on HatPreview card')
    await page.getByRole('button', { name: 'Close preview' }).click()
    await previewDialog.waitFor({ state: 'detached' })

    // Mandatory validation catches empty required fields
    await page.locator('#hat-city').fill('')
    await page.getByRole('button', { name: 'Publish Hat', exact: true }).click()
    const errorSummary = page.locator('form [role="alert"]').first()
    await errorSummary.waitFor()
    const summaryText = await errorSummary.innerText()
    for (const label of ['Tagline', 'Name', 'Location', 'Niche description', 'Category', 'Price', 'Delivery mode', 'Media']) {
      assert.ok(summaryText.includes(label), `Missing mandatory error summary for ${label}: ${summaryText}`)
    }

    // Switching Hat type to Client syncs Hiring duration, labels, and clears niche + fields
    await nicheInput.fill('Drone Wedding Videography')
    await statusSelect.selectOption('Client')
    assert.equal(await statusSelect.inputValue(), 'Client')
    assert.equal(await nicheInput.getAttribute('placeholder'), 'Describe the niche you need')
    assert.equal(await nicheInput.inputValue(), '')
    assert.equal(await section.locator('#hat-hiring-duration').count(), 1)
    assert.equal(await page.locator('label[for="hat-amount"]').innerText(), 'Your budget')
    assert.equal(await page.locator('label[for="hat-rate-unit"]').innerText(), 'Pay unit')
    assert.match(await page.locator('#hat-section-media').innerText(), /Media · Optional/)

    // Language audit inside Engagement section
    const sectionAudit = await section.evaluate((el) => ({
      text: el.innerText || '',
      placeholders: [...el.querySelectorAll('input, textarea')].map((i) => i.placeholder || '').join(' '),
    }))
    const forbiddenUi = /\bfee\s*%|\bsplit\b|\bcut\b|%|skill/i
    assert.ok(!forbiddenUi.test(sectionAudit.text))
    assert.ok(!forbiddenUi.test(sectionAudit.placeholders))

    // Screenshots of redesigned Create Hat form
    await page.locator('main header').scrollIntoViewIfNeeded()
    await page.screenshot({ path: `test-results/create-hat-top-${width}.png` })
    await section.scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
    await page.screenshot({ path: `test-results/engagement-types-${width}.png` })

    // Complete all mandatory fields on Talent Sponsorship (zero media required!) and publish
    await statusSelect.selectOption('Talent')
    await typeSelect.selectOption('Sponsorship')
    await page.locator('#hat-description').fill('Live campus documentary tour')
    await page.locator('#hat-name').fill('Tour Doc')
    await page.locator('#hat-city').fill('Yaba, Lagos')
    await nicheInput.fill('Documentary Touring Series')
    await page.locator('#hat-engagement-field-amount_needed').fill('150000')
    await page.locator('#hat-engagement-field-why_needed').fill('Tour camera & sound crew')
    await page.locator('#hat-engagement-field-sponsor_gets').fill('Opening credits logo')
    await page.locator('#hat-engagement-field-duration').fill('6 weeks')
    await page.locator('#hat-category').fill('Photography & Videography')
    await page.locator('#hat-amount').fill('150000')
    await page.locator('label').filter({ has: page.locator('input[name="hat-delivery"][value="Remote"]') }).click()

    await page.getByRole('button', { name: 'Publish Hat', exact: true }).click()
    await page.waitForURL('**/my-hats')
    assert.equal(submissions.at(-1).role, 'talent')
    assert.equal(submissions.at(-1).hat_title, 'Documentary Touring Series')
    assert.equal(submissions.at(-1).engagement_status, 'Talent')
    assert.equal(submissions.at(-1).engagement_type, 'Sponsorship')
    assert.deepEqual(submissions.at(-1).media, [])

    // Verify Bentofield card renders WITHOUT Country of origin and with ZERO blank media box
    await page.goto('http://127.0.0.1:5185/bento')
    const card = page.locator('article').filter({ hasText: 'Tour Doc' }).first()
    await card.waitFor()
    const cardText = await card.innerText()
    assert.ok(!cardText.includes('Nigeria'), `Country of origin must not appear on BentoCard: ${cardText}`)
    assert.ok(cardText.includes('Yaba, Lagos'))

    assert.deepEqual(errors, [])
    await context.close()
  }

  // Single-role accounts synchronize and lock Hat type
  for (const [accountRole, expectedStatus, expectedPlaceholder] of [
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
        return respond({ user: { id: 'owner', username: 'solo', full_name: 'Solo User', country: 'Nigeria', role: accountRole } })
      }
      return respond({ hats: [], categories: [{ name: 'Music & Audio' }], suggestions: [] })
    })
    await page.goto('http://127.0.0.1:5185/create')
    await page.locator('#hat-engagement-status').waitFor()
    assert.equal(await page.locator('#hat-engagement-status').inputValue(), expectedStatus)
    assert.equal(await page.locator('#hat-engagement-status').isDisabled(), true)
    assert.equal(await page.locator('#hat-engagement-niche').getAttribute('placeholder'), expectedPlaceholder)
    assert.match(await page.locator('#hat-section-engagement').innerText(), new RegExp(`Synced with your ${expectedStatus} account`))
    await context.close()
  }

  console.log('Engagement UI, Basic Info, Pricing/Rate-unit sync, Delivery mode, and Bentofield checks passed on desktop & mobile.')
} finally {
  await browser?.close()
  await vite.close()
}
