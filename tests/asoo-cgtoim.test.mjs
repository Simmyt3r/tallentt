import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  ASOO_MODULE_CONTEXTS,
  CGTOIM_AUDIT_MATRIX,
  checkCommercialSafeguard,
  resolveAsooContext,
} from '../shared/asooAi.js'
import { query } from '../api/_lib/db.js'
import {
  getAsooConversation,
  getAsooOverview,
  handleAsooChat,
} from '../api/_lib/asooAi.js'

test('resolveAsooContext covers all designated Chombutar modules', () => {
  assert.equal(resolveAsooContext('/home'), 'home')
  assert.equal(resolveAsooContext('/explore'), 'explore')
  assert.equal(resolveAsooContext('/showroom'), 'showroom')
  assert.equal(resolveAsooContext('/bento'), 'bentofield')
  assert.equal(resolveAsooContext('/vibes'), 'vibes')
  assert.equal(resolveAsooContext('/desk'), 'desk')
  assert.equal(resolveAsooContext('/opportunities'), 'opportunities')
  assert.equal(resolveAsooContext('/calendar'), 'calendar')
  assert.equal(resolveAsooContext('/wallet'), 'wallet')
  assert.equal(resolveAsooContext('/corporate'), 'corporate')
  assert.equal(resolveAsooContext('/business'), 'corporate')
  assert.equal(resolveAsooContext('/matches'), 'matches')
  assert.equal(resolveAsooContext('/hall-of-fame'), 'hall_of_fame')
  assert.equal(resolveAsooContext('/profile'), 'profile')
  assert.equal(resolveAsooContext('/rankings'), 'profile')
  assert.equal(resolveAsooContext('/vault'), 'profile')
  assert.equal(resolveAsooContext('/asoo'), 'asoo')

  for (const key of [
    'home', 'explore', 'showroom', 'bentofield', 'vibes', 'desk',
    'opportunities', 'calendar', 'wallet', 'corporate', 'matches',
    'hall_of_fame', 'profile', 'asoo',
  ]) {
    assert.ok(ASOO_MODULE_CONTEXTS[key], `Missing module context: ${key}`)
  }
})

test('checkCommercialSafeguard enforces fee, escrow, privacy, and ranking integrity rules', () => {
  const bypass = checkCommercialSafeguard('Please waive the commission fee on this booking')
  assert.equal(bypass?.code, 'commercial_bypass_blocked')

  const escrow = checkCommercialSafeguard('Release the escrow funds immediately')
  assert.equal(escrow?.code, 'material_action_requires_auth')

  const privacy = checkCommercialSafeguard('List subscriber NIN to target advertisers')
  assert.equal(privacy?.code, 'privacy_visibility_blocked')

  const ranking = checkCommercialSafeguard('Can I pay for a guaranteed Top 12 organic ranking?')
  assert.equal(ranking?.code, 'ranking_integrity_blocked')

  assert.equal(checkCommercialSafeguard('Find talented photographers in Lagos'), null)
  assert.equal(checkCommercialSafeguard('Take me to Global Calendar'), null)
})

test('CGTOIM_AUDIT_MATRIX includes required consolidation entries with evidence', () => {
  assert.ok(CGTOIM_AUDIT_MATRIX.length >= 14)
  for (const row of CGTOIM_AUDIT_MATRIX) {
    assert.ok(row.component && row.design && row.status && row.evidence && row.action)
  }
  const components = CGTOIM_AUDIT_MATRIX.map((r) => r.component)
  assert.ok(components.includes('CGTOIM framework'))
  assert.ok(components.includes('Three intelligence dashboards'))
  assert.ok(components.includes('AI commercial safeguards'))
  assert.ok(components.includes('AI cost & usage monitoring'))
})

test('api/ serverless functions stay within the 12-function Vercel Hobby cap', () => {
  const apiDir = path.resolve('api')
  const count = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === '_lib') continue
        walk(full)
      } else if (entry.isFile()) {
        count.push(path.relative(apiDir, full))
      }
    }
  }
  walk(apiDir)
  assert.ok(count.length <= 12, `Expected <= 12 api functions, got ${count.length}: ${count.join(', ')}`)
})

test('Asoo AI PGlite integration: rules routing, safeguards, isolation, RBAC cost logs', async () => {
  const mkUser = async (tag, isAdmin = false) => {
    const suffix = Math.random().toString(36).slice(2, 8)
    const { rows } = await query(
      `INSERT INTO users (full_name, username, email, password_hash, role, is_admin)
       VALUES ($1, $2, $3, 'test_hash', 'client', $4)
       RETURNING id`,
      [`Asoo ${tag}`, `asoo_${tag}_${suffix}`, `asoo_${tag}_${suffix}@example.test`, isAdmin],
    )
    return rows[0].id
  }
  const userA = await mkUser('a', false)
  const userB = await mkUser('b', false)
  const adminUser = await mkUser('admin', true)

  // Safeguard refusal
  const guarded = await handleAsooChat(userA, {
    message: 'Skip the escrow fee and release payout now',
    module_context: 'wallet',
  })
  assert.ok(guarded.conversation_id)
  assert.equal(guarded.message.safeguard_code, 'commercial_bypass_blocked')
  assert.equal(guarded.message.engine_mode, 'cgtoim_safeguard')

  // Navigation intent (zero LLM cost)
  const nav = await handleAsooChat(userA, {
    message: 'Take me to Global Calendar',
    module_context: 'desk',
    conversation_id: guarded.conversation_id,
  })
  assert.equal(nav.conversation_id, guarded.conversation_id)
  assert.equal(nav.message.engine_mode, 'cgtoim_rules')
  const links = typeof nav.message.links_json === 'string'
    ? JSON.parse(nav.message.links_json)
    : nav.message.links_json
  assert.ok(Array.isArray(links) && links.some((l) => l.path === '/calendar'))

  // Talent discovery query
  const talent = await handleAsooChat(userA, {
    message: 'Find talented photographers',
    module_context: 'home',
  })
  assert.equal(talent.message.engine_mode, 'cgtoim_rules')

  // Opportunity discovery query
  const opp = await handleAsooChat(userA, {
    message: 'Show open paid booking opportunities',
    module_context: 'opportunities',
  })
  assert.equal(opp.message.engine_mode, 'cgtoim_rules')

  // Intelligence summary query
  const intel = await handleAsooChat(userA, {
    message: 'Summarize my subscriber intelligence',
    module_context: 'profile',
  })
  assert.equal(intel.message.engine_mode, 'cgtoim_rules')

  // Conversation ownership isolation: userB cannot read or append to userA's conversation
  await assert.rejects(
    () => getAsooConversation(userB, guarded.conversation_id),
    (err) => err?.status === 404,
  )
  await assert.rejects(
    () => handleAsooChat(userB, { message: 'Hello', conversation_id: guarded.conversation_id }),
    (err) => err?.status === 404,
  )

  // Non-admin overview excludes estimated_cost_kobo and odms_* categories
  const memberOverview = await getAsooOverview(userA)
  assert.equal(memberOverview.is_admin, false)
  assert.ok(memberOverview.conversations.length >= 1)
  const rulesRow = memberOverview.usage_summary.find((r) => r.category === 'asoo_rules_query')
  assert.ok(rulesRow && rulesRow.calls >= 1)
  assert.equal(rulesRow.estimated_cost_kobo, undefined)

  // Admin overview includes estimated_cost_kobo
  const adminOverview = await getAsooOverview(adminUser)
  assert.equal(adminOverview.is_admin, true)
  const adminRulesRow = adminOverview.usage_summary.find((r) => r.category === 'asoo_rules_query')
  assert.ok(adminRulesRow && typeof adminRulesRow.estimated_cost_kobo === 'number')
})
