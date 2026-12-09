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
        savedHat = { ...body, id: 'hat-eng-1', user_id: 'owner', active: true, availability: true }
        return respond({ hat: savedHat }, 201)
      }
      if (url.pathname === '/api/hats/hat-eng-1' && req.method() === 'GET') {
        return respond({ hat: savedHat })
      }
      if (url.searchParams.has('categories')) {
        return respond({ categories: [{ name: 'Photography & Videography' }] })
      }
      return respond({ hats: [], suggestions: [] })
    })

    await page.goto('http://127.0.0.1:5185/create')
    const section = page.locator('#hat-section-engagement')
    await section.waitFor()

    // Check 1: Load shows Talent + Paid Booking, niche + Paid Booking fields completely blank, and Talent language across form
    const statusSelect = page.locator('#hat-engagement-status')
    const typeSelect = page.locator('#hat-engagement-type')
    const nicheInput = page.locator('#hat-engagement-niche')

    assert.equal(await statusSelect.inputValue(), 'Talent')
    assert.equal(await statusSelect.isDisabled(), false)
    assert.equal(await typeSelect.inputValue(), 'Paid Booking')
    assert.equal(await nicheInput.inputValue(), '')
    assert.equal(await page.locator('#hat-engagement-niche-heading').innerText(), 'Describe your niche')
    assert.equal(await page.locator('label[for="hat-title"]').innerText(), 'What service are you available for?')
    assert.equal(await page.locator('label[for="hat-requirements"]').innerText(), 'About this service')
    assert.equal(await page.locator('label[for="hat-amount"]').innerText(), 'Your price')
    assert.equal(await page.locator('label[for="hat-rate-unit"]').innerText(), 'Rate unit')
    assert.match(await page.locator('#hat-section-availability').innerText(), /When are you available\?/)
    assert.match(await page.locator('#hat-section-availability-status').innerText(), /Open for bookings/)

    const paidTalentFields = ['price_per_project', 'price_per_day', 'availability', 'delivery_time', 'whats_included']
    for (const key of paidTalentFields) {
      const input = page.locator(`#hat-engagement-field-${key}`)
      await input.waitFor()
      assert.equal(await input.inputValue(), '', `Paid Booking field ${key} must start empty`)
    }

    // Check 6: Plain heading (no button/arrow/click toggle), single heading below dropdowns, no preview section, no close on niche, no Add button
    assert.equal(await page.locator('#hat-section-engagement-title').innerText(), '2 Engagement Types')
    assert.equal(await page.locator('#hat-section-engagement-title button, #hat-section-engagement-title svg, #hat-section-engagement-title select').count(), 0)
    assert.equal(await section.locator('h3').count(), 1)
    assert.equal(await section.getByRole('button', { name: /\bAdd\b|close|dismiss|hide|preview/i }).count(), 0)

    // Check 7 (part A): Fill niche and Paid Booking field, then switch Status to Client -> clears niche + fields, syncs ENTIRE form to Client
    await nicheInput.fill('Drone Wedding Videography')
    await page.locator('#hat-engagement-field-availability').fill('Weekends')
    await statusSelect.selectOption('Client')

    // Check 2 & 7: Status flipped to Client, heading flipped to "Describe the niche you need", inputs cleared, AND Section 1/Pricing/Schedule/Availability flipped to Client
    assert.equal(await statusSelect.inputValue(), 'Client')
    assert.equal(await typeSelect.inputValue(), 'Paid Booking')
    assert.equal(await page.locator('input[name="hat-role"][value="client"]').isChecked(), true)
    assert.equal(await page.locator('#hat-engagement-niche-heading').innerText(), 'Describe the niche you need')
    assert.equal(await nicheInput.inputValue(), '', 'niche must clear on Card Status change')
    assert.match(await page.locator('#hat-engagement-instruction').innerText(), /for talents to apply.*Chombutar escrow/)
    assert.equal(await page.locator('label[for="hat-title"]').innerText(), 'Who are you looking for?')
    assert.equal(await page.locator('label[for="hat-requirements"]').innerText(), 'Job requirements')
    assert.equal(await page.locator('label[for="hat-amount"]').innerText(), 'Your budget')
    assert.equal(await page.locator('label[for="hat-rate-unit"]').innerText(), 'Pay unit')
    assert.match(await page.locator('#hat-section-availability').innerText(), /When do you need them\?/)
    assert.match(await page.locator('#hat-section-availability-status').innerText(), /Open for applications/)

    const paidClientFields = ['budget', 'job_description', 'deadline', 'location_remote']
    for (const key of paidClientFields) {
      const input = page.locator(`#hat-engagement-field-${key}`)
      await input.waitFor()
      assert.equal(await input.inputValue(), '', `Client Paid Booking field ${key} must be empty`)
    }
    assert.equal(await page.locator('#hat-engagement-field-price_per_project').count(), 0)

    // Check 3: Change Type to Sponsorship -> fields flip cleanly, Paid Booking-only fields disappear
    await nicheInput.fill('Temporary niche text')
    await page.locator('#hat-engagement-field-budget').fill('50000')
    await typeSelect.selectOption('Sponsorship')

    assert.equal(await statusSelect.inputValue(), 'Client')
    assert.equal(await typeSelect.inputValue(), 'Sponsorship')
    assert.equal(await nicheInput.inputValue(), '', 'niche must clear on Engagement Type change')
    for (const oldKey of ['job_description', 'deadline', 'location_remote']) {
      assert.equal(await page.locator(`#hat-engagement-field-${oldKey}`).count(), 0, `stale Paid Booking field ${oldKey} disappeared`)
    }
    for (const spKey of ['budget', 'exposure_wanted', 'duration', 'brand_company']) {
      await page.locator(`#hat-engagement-field-${spKey}`).waitFor()
      assert.equal(await page.locator(`#hat-engagement-field-${spKey}`).inputValue(), '', `Sponsorship field ${spKey} cleared to blank`)
    }

    // Check 4: Change Type to Collaboration -> peer-only logic holds on Client AND Talent (via Section 1 radio switch!)
    await typeSelect.selectOption('Collaboration')
    assert.match(await page.locator('#hat-engagement-instruction').innerText(), /Collaboration is peer-only: Client with Client\./)
    await nicheInput.fill('Will clear on Section 1 role change')
    await page.locator('label').filter({ has: page.locator('input[name="hat-role"][value="talent"]') }).click()
    assert.equal(await statusSelect.inputValue(), 'Talent', 'Section 1 role switch must synchronize Section 2 status')
    assert.equal(await nicheInput.inputValue(), '', 'Section 1 role switch must clear niche')
    assert.match(await page.locator('#hat-engagement-instruction').innerText(), /Collaboration is peer-only: Talent with Talent\./)

    // Re-selecting already active type triggers highlight without duplicating panel
    await typeSelect.dispatchEvent('change')
    assert.equal(await page.locator('#hat-engagement-fields-panel').count(), 1)
    assert.equal(await page.locator('#hat-engagement-fields-panel').getAttribute('data-highlighted'), 'true')

    // Check 5: No visible text/labels/placeholders inside Section 2 contain fee %, %, cut, split, or "skill"
    const sectionAudit = await section.evaluate((el) => {
      const text = el.innerText || ''
      const placeholders = [...el.querySelectorAll('input, textarea')].map((i) => i.placeholder || '').join(' ')
      return { text, placeholders }
    })
    const forbiddenUi = /\bfee\s*%|\bsplit\b|\bcut\b|%|skill/i
    assert.ok(!forbiddenUi.test(sectionAudit.text), `Unexpected text in Section 2: ${sectionAudit.text}`)
    assert.ok(!forbiddenUi.test(sectionAudit.placeholders), `Unexpected placeholder in Section 2: ${sectionAudit.placeholders}`)

    // Layout & mobile check
    await section.scrollIntoViewIfNeeded()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `Horizontal overflow at width ${width}`)
    await page.screenshot({ path: `test-results/engagement-types-${width}.png` })

    // End-to-end save + Edit hydration round-trip (as Client role so no media upload needed)
    await statusSelect.selectOption('Client')
    await typeSelect.selectOption('Sponsorship')
    await nicheInput.fill('Documentary Touring Series')
    await page.locator('#hat-engagement-field-budget').fill('150000')
    await page.locator('#hat-engagement-field-exposure_wanted').fill('Opening credits logo')
    await page.locator('#hat-engagement-field-duration').fill('6 weeks')

    await page.locator('#hat-name').fill('Tour Doc')
    await page.locator('#hat-title').fill('Tour Sponsorship')
    await page.locator('#hat-category').fill('Photography & Videography')
    await page.locator('#hat-hiring-duration').selectOption('3 months')
    await page.locator('#hat-amount').fill('150000')
    await page.locator('label').filter({ has: page.locator('input[name="hat-delivery"][value="Remote"]') }).click()

    await page.getByRole('button', { name: 'Publish Hat', exact: true }).click()
    await page.waitForURL('**/my-hats')
    assert.equal(submissions.at(-1).role, 'client')
    assert.equal(submissions.at(-1).engagement_status, 'Client')
    assert.equal(submissions.at(-1).engagement_type, 'Sponsorship')
    assert.equal(submissions.at(-1).engagement_niche, 'Documentary Touring Series')
    assert.equal(submissions.at(-1).engagement_fields.exposure_wanted, 'Opening credits logo')

    await page.goto('http://127.0.0.1:5185/create?edit=hat-eng-1')
    await page.locator('#hat-engagement-niche').waitFor()
    assert.equal(await page.locator('#hat-engagement-status').inputValue(), 'Client')
    assert.equal(await page.locator('#hat-engagement-status').isDisabled(), true, 'Status locked on Edit')
    assert.equal(await page.locator('#hat-engagement-type').inputValue(), 'Sponsorship')
    assert.equal(await page.locator('#hat-engagement-niche').inputValue(), 'Documentary Touring Series')
    assert.equal(await page.locator('#hat-engagement-field-exposure_wanted').inputValue(), 'Opening credits logo')

    assert.deepEqual(errors, [])
    await context.close()
  }

  // Verify single-role accounts (Talent-only & Client-only) synchronize and lock Card Status / Type
  for (const [accountRole, expectedStatus, expectedHeading, expectedTitleLabel] of [
    ['talent', 'Talent', 'Describe your niche', 'What service are you available for?'],
    ['client', 'Client', 'Describe the niche you need', 'Who are you looking for?'],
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
    assert.equal(await page.locator('label[for="hat-title"]').innerText(), expectedTitleLabel)
    assert.match(await page.locator('#hat-section-engagement').innerText(), new RegExp(`Synced with your ${expectedStatus} mode`))
    await context.close()
  }

  console.log('Engagement Type Section 2 UI & mode/language synchronization verified on desktop & mobile.')
} finally {
  await browser?.close()
  await vite.close()
}
