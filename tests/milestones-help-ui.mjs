import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdir } from 'node:fs/promises'
import { optOutPageToursForFixture } from './page-tour-fixture.mjs'
import { ENGAGEMENT_TYPES } from '../shared/engagementTypes.js'

const root = fileURLToPath(new URL('..', import.meta.url))
const port = 5198
let vite
let browser

const user = {
  id: '11111111-1111-4111-8111-111111111111',
  username: 'studio',
  fullName: 'Studio Designer',
  name: 'Studio Designer',
  role: 'dual',
  isAdmin: false,
}

const send = (route, data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })

try {
  await mkdir('test-results', { recursive: true })
  vite = await preview({ root, preview: { host: '127.0.0.1', port, strictPort: true } })
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  })

  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 850 }, serviceWorkers: 'block' })
    await optOutPageToursForFixture(context)
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', (err) => pageErrors.push(err.message))

    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('.js')) return route.continue()
      const action = url.searchParams.get('action')
      if (url.pathname === '/api/auth') {
        if (action === 'orbit') {
          return send(route, {
            score: 48.1,
            milestones: {
              verified: {
                by_verb: [
                  { verb: 'Book', lane: 'talent', points: '5.0' },
                  { verb: 'Collab', lane: 'talent', points: '3.0' },
                  { verb: 'Showcase', lane: 'talent', points: '0.1' },
                ],
              },
              keep_up: { points: 1 },
            },
          })
        }
        return send(route, { user })
      }
      if (url.pathname === '/api/hats') {
        if (url.searchParams.get('hat_allowance') === '1') {
          return send(route, { enabled: true, baseline: 10, used: 2, total: 12, remaining: 10, credits: { Book: 2 } })
        }
        return send(route, { hats: [] })
      }
      if (url.pathname === '/api/showroom') {
        if (action === 'discovery_cases') return send(route, { cases: [] })
        return send(route, { hats: [], galleryPosts: [], categories: [] })
      }
      if (url.pathname === '/api/escrows') {
        if (url.searchParams.get('milestone_seals') === '1') {
          return send(route, {
            seals: [],
            sources: [
              {
                verb: 'Collab',
                engagement_type: 'Mentorship / Coaching',
                source_id: '44444444-4444-4444-8444-444444444444',
                title: '1-on-1 Lighting Session',
                counterparty: 'learner_one',
                occurred_at: '2026-12-01T10:00:00Z',
              },
            ],
          })
        }
        return send(route, { conversations: [], counts: {} })
      }
      return send(route, { notifications: [], count: 0, items: [] })
    })

    await page.goto(`http://127.0.0.1:${port}/milestones`)
    await page.getByRole('heading', { name: 'Verified Milestones' }).waitFor()

    // No search input on Verified Milestones
    assert.equal(await page.getByRole('textbox', { name: /Search/i }).count(), 0)

    // Milestone dropdown lists all 11 engagement types from Create Hat
    const milestoneSelect = page.getByRole('combobox', { name: 'Milestone' })
    const optionTexts = await milestoneSelect.locator('option').allInnerTexts()
    assert.equal(optionTexts.length, 11)
    for (const engagement of ENGAGEMENT_TYPES) {
      assert.ok(optionTexts.some((txt) => txt.startsWith(engagement)), `Missing ${engagement} in Milestone dropdown`)
    }

    // Selecting Mentorship / Coaching reveals matching source
    await milestoneSelect.selectOption('Mentorship / Coaching')
    const sourceOptions = await page.getByLabel('Eligible verified transaction').locator('option').allInnerTexts()
    assert.ok(sourceOptions.some((txt) => txt.includes('1-on-1 Lighting Session')))

    // Explanatory notes appear at the bottom with clear headings
    const notesHeading = page.getByRole('heading', { name: 'Explanatory notes & milestone rules' })
    await notesHeading.scrollIntoViewIfNeeded()
    await notesHeading.waitFor()
    await page.getByRole('heading', { name: 'Orbit points & recorded evidence' }).waitFor()
    await page.getByRole('heading', { name: 'Two-party Seals & in-platform consent' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `milestones overflow ${width}`)
    await page.screenshot({ path: `test-results/milestones-${width}.png`, animations: 'disabled' })

    // Navigate to Help & Guides via link at bottom of Verified Milestones
    await page.getByRole('link', { name: 'Open Help & Guides' }).click()
    await page.getByRole('heading', { name: 'Help & Guides' }).waitFor()
    await page.getByRole('textbox', { name: 'Search help topics' }).fill('Niche Card')
    await page.getByRole('heading', { name: 'Niche Card · Talent & Client reputation' }).waitFor()
    assert.equal(await page.getByRole('heading', { name: 'Discovery reviews & appeals' }).count(), 0)
    await page.getByRole('textbox', { name: 'Search help topics' }).fill('')
    await page.screenshot({ path: `test-results/help-${width}.png`, fullPage: true, animations: 'disabled' })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `help overflow ${width}`)

    assert.deepEqual(pageErrors, [])
    await context.close()
  }
  console.log('Verified Milestones & Help UI tests passed')
} finally {
  await browser?.close()
  if (vite) await new Promise((resolve) => vite.httpServer.close(resolve))
}
