import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ENGAGEMENT_TYPES } from '../shared/engagementTypes.js'
import {
  MILESTONE_ENGAGEMENT_OPTIONS,
  canonicalSealVerb,
  isSupportedMilestoneInput,
  sourceMatchesEngagement,
} from '../shared/milestoneEngagements.js'
import { MILESTONE_EXPLANATORY_TOPICS, PLATFORM_HELP_TOPICS } from '../src/data/helpTopics.js'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

test('Niche Card rebranding, copy updates, and borderless QR container', () => {
  const card = read('src/components/WorkPass.jsx')
  const drawer = read('src/components/WorkPassDrawer.jsx')
  const artwork = read('src/lib/workPassArtwork.js')

  assert.match(card, /aria-label="Niche Card"/)
  assert.match(card, /caption="TRUE NICHE · REAL OUTCOME"/)
  assert.match(card, /ENGAGE · TRUST · GROW/)
  assert.match(card, /Your Niche reputation · Separate roles/)
  assert.match(card, /Recent engagement evidence/)
  assert.match(card, /Listed niches/)
  assert.match(card, /\{data\.tier\} Niche Card/)
  assert.doesNotMatch(card, /These are evidence contributions under the current Orbit calibration/)
  assert.doesNotMatch(card, /border-2 border-white\/45/)
  assert.match(drawer, /aria-label="ChombuTar Niche Card"/)
  assert.match(artwork, /TRUE NICHE\s+·\s+REAL OUTCOME/)
  assert.match(artwork, /ENGAGE\s+·\s+TRUST\s+·\s+GROW/)
  assert.match(artwork, /NICHE CARD/)
})

test('Verified Milestones hides search, lists all 11 Create Hat engagements, and puts titled notes at bottom', () => {
  const page = read('src/pages/MilestoneCenter.jsx')
  assert.match(page, /<CompactPageHeader title="Verified Milestones" showSearch=\{false\}\/>/)
  assert.deepEqual(
    MILESTONE_ENGAGEMENT_OPTIONS.map((item) => item.value),
    ENGAGEMENT_TYPES,
  )
  assert.equal(MILESTONE_ENGAGEMENT_OPTIONS.length, 11)
  assert.equal(canonicalSealVerb('Hire'), 'Hire')
  assert.equal(canonicalSealVerb('Sponsorship'), 'Sponsor')
  assert.equal(canonicalSealVerb('Paid Booking'), 'Collab')
  assert.equal(canonicalSealVerb('Workshop / Masterclass'), 'Collab')
  assert.equal(isSupportedMilestoneInput('Exhibition / Showcase'), true)
  assert.equal(sourceMatchesEngagement({ verb: 'Sponsor', engagement_type: 'Sponsorship' }, 'Sponsorship'), true)
  assert.equal(sourceMatchesEngagement({ verb: 'Collab', engagement_type: 'Mentorship / Coaching' }, 'Mentorship / Coaching'), true)

  const headerIndex = page.indexOf('<CompactPageHeader title="Verified Milestones" showSearch={false}/>')
  const formIndex = page.indexOf('Request a verified Seal')
  const notesIndex = page.indexOf('Explanatory notes &amp; milestone rules')
  assert.ok(headerIndex !== -1 && formIndex !== -1 && notesIndex !== -1)
  assert.ok(notesIndex > formIndex, 'Explanatory notes section must appear at the bottom after interactive sections')
  assert.match(page, /MILESTONE_EXPLANATORY_TOPICS\.map/)
  assert.match(page, /<Link to="\/help#orbit-evidence"/)
  assert.ok(MILESTONE_EXPLANATORY_TOPICS.every((t) => t.title && t.body))
})

test('Help & Guides route and predefined help topics are registered', () => {
  const nav = read('src/lib/nav.js')
  const app = read('src/App.jsx')
  const help = read('src/pages/Help.jsx')
  assert.match(nav, /to: '\/help'.*label: 'Help & Guides'/)
  assert.match(app, /path="\/help" element=\{<ProtectedRoute><Help \/><\/ProtectedRoute>\}/)
  assert.match(help, /title="Help & Guides"/)
  assert.ok(PLATFORM_HELP_TOPICS.some((t) => t.body.includes('Orbit points require recorded evidence.')))
  assert.ok(PLATFORM_HELP_TOPICS.some((t) => t.id === 'niche-card-overview'))
  assert.ok(PLATFORM_HELP_TOPICS.some((t) => t.id === 'engagement-types'))
})
