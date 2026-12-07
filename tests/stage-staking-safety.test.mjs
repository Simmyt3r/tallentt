import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'
import {
  STAKING_SAFETY_SPEC,
  evaluateRefundRuleConflicts,
  evaluateStakingActivationReadiness,
  isLuckGameCategory,
} from '../shared/stakingSafetySpec.js'
import {
  assertSkillOnlyGame,
  dryRunStakingEligibilityCheck,
  getStakingSafetySpec,
  rejectRealMoneyStakingActivation,
} from '../api/_lib/stakingSafety.js'

const adminId = randomUUID()
const playerId = randomUUID()
let db, pool, games

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-live-stage-competitions-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-physical-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-games-2026-12.sql', import.meta.url), 'utf8'))

  await pool.query(
    `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin)
     VALUES ($1, 'safety_admin', 'Admin', 'safety_admin@example.test', 'hash', 'dual', TRUE),
            ($2, 'safety_player', 'Player', 'safety_player@example.test', 'hash', 'talent', FALSE)`,
    [adminId, playerId],
  )
  await pool.query(`INSERT INTO wallets(user_id, balance) VALUES ($1, 5000)`, [playerId])

  games = await import('../api/_lib/stageGames.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('Non-financial specification keeps real-money staking inactive and flags unresolved blockers', () => {
  assert.equal(STAKING_SAFETY_SPEC.realMoneyStakingActive, false)
  assert.equal(STAKING_SAFETY_SPEC.luckGamesAllowed, false)

  const spec = getStakingSafetySpec()
  assert.equal(spec.financial_writes_enabled, false)
  assert.equal(spec.real_money_staking_active, false)
  assert.equal(spec.blockingRequirements.length, 3)
  assert.ok(spec.blockingRequirements.every((b) => b.resolved === false))
})

test('Contradictory refund rule analyzer detects conflicts and clears only when harmonized', () => {
  const conflicting = evaluateRefundRuleConflicts({
    disconnect_behavior: 'forfeit',
    refund_on_disconnect: 'full_refund',
    draw_behavior: 'full_refund',
    retain_platform_fee_on_draw: true,
    pre_start_cancel: 'refund_all',
    cancel_after_lock: 'forfeit_deposit',
  })
  assert.equal(conflicting.hasConflicts, true)
  assert.deepEqual(conflicting.conflicts, [
    'disconnect_forfeit_vs_full_refund',
    'mutual_draw_full_refund_vs_platform_fee_retention',
    'pre_start_cancel_vs_lock_forfeiture',
  ])

  const harmonized = evaluateRefundRuleConflicts({
    disconnect_behavior: 'forfeit',
    refund_on_disconnect: 'no_refund_after_grace',
    draw_behavior: 'split_equal',
    retain_platform_fee_on_draw: false,
    pre_start_cancel: 'refund_all',
    cancel_after_lock: 'sponsor_review_hold',
  })
  assert.equal(harmonized.hasConflicts, false)
  assert.equal(harmonized.conflicts.length, 0)

  // Even if future flags clear, current release remains fail-closed non-activatable
  const evalFuture = evaluateStakingActivationReadiness({
    legalCleared: true,
    providerCleared: true,
    ownerSignedOff: true,
    refundRules: {
      disconnect_behavior: 'forfeit',
      refund_on_disconnect: 'no_refund_after_grace',
      draw_behavior: 'split_equal',
      retain_platform_fee_on_draw: false,
      pre_start_cancel: 'refund_all',
      cancel_after_lock: 'sponsor_review_hold',
    },
    gameCategory: 'chess',
    isSkillBased: true,
  })
  assert.equal(evalFuture.specCompliantForFutureReview, true)
  assert.equal(evalFuture.activatableInCurrentRelease, false)
})

test('No luck games: prohibits roulette, slots, dice_gamble, coin_flip and non-skill third-party registrations', async () => {
  for (const term of ['roulette', 'slot', 'dice_gamble', 'coin_flip', 'wheel_of_fortune']) {
    assert.equal(isLuckGameCategory(term), true)
    assert.throws(() => assertSkillOnlyGame({ gameCode: term }), (err) => err.status === 403)
  }

  await assert.rejects(
    games.adminGameLicensingAction(adminId, {
      operation: 'register_third_party',
      game_code: 'royal_roulette',
      display_name: 'Royal Roulette Spin',
      provider_name: 'ChanceCorp',
    }),
    (err) => err.status === 403,
  )

  await assert.rejects(
    games.adminGameLicensingAction(adminId, {
      operation: 'register_third_party',
      game_code: 'skill_spin_custom',
      display_name: 'Custom Spin',
      provider_name: 'ChanceCorp',
      is_skill_based: false,
    }),
    (err) => err.status === 403,
  )
})

test('Fail-closed real-money staking guard throws 503 with zero wallet/escrow mutations', () => {
  assert.throws(() => rejectRealMoneyStakingActivation({ game_code: 'chess' }), (err) => err.status === 503)
  assert.throws(() => rejectRealMoneyStakingActivation({ game_code: 'roulette' }), (err) => err.status === 403)

  const dryRun = dryRunStakingEligibilityCheck({
    game_category: 'chess',
    legal_cleared: false,
    provider_cleared: false,
  })
  assert.equal(dryRun.dry_run_only, true)
  assert.equal(dryRun.financial_mutations, 0)
  assert.equal(dryRun.real_money_staking_active, false)
})

test('Staking safety harness leaves wallet and escrow tables untouched', async () => {
  const { rows: w } = await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [playerId])
  const { rows: wt } = await pool.query('SELECT COUNT(*)::int AS n FROM wallet_transactions')
  assert.equal(Number(w[0].balance), 5000)
  assert.equal(Number(wt[0].n), 0)
})
