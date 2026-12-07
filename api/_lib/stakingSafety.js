// Task 16: Non-financial Staking Safety runtime guards & test-only evaluation harness.
// Deliberately contains ZERO wallet, escrow, or payment writes.
import {
  REAL_MONEY_STAKING_ACTIVE,
  LUCK_GAMES_ALLOWED,
  STAKING_SAFETY_SPEC,
  evaluateRefundRuleConflicts,
  evaluateStakingActivationReadiness,
  isLuckGameCategory,
} from '../../shared/stakingSafetySpec.js'

const bad = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra })

export function getStakingSafetySpec() {
  return {
    ...STAKING_SAFETY_SPEC,
    financial_writes_enabled: false,
    real_money_staking_active: REAL_MONEY_STAKING_ACTIVE,
    luck_games_allowed: LUCK_GAMES_ALLOWED,
  }
}

export function assertSkillOnlyGame({ gameCode = '', displayName = '', category = '', isSkillBased = true } = {}) {
  if (isSkillBased === false || isLuckGameCategory(gameCode) || isLuckGameCategory(displayName) || isLuckGameCategory(category)) {
    throw bad(403, 'Luck and chance games are strictly prohibited on Stage; only skill-based competitions are permitted.')
  }
}

export function dryRunStakingEligibilityCheck(body = {}) {
  const gameCategory = String(body?.game_category || body?.game_code || 'chess').trim()
  const isSkillBased = body?.is_skill_based !== false
  const refundRules = body?.refund_rules && typeof body.refund_rules === 'object' ? body.refund_rules : null

  const conflictReport = refundRules
    ? evaluateRefundRuleConflicts(refundRules)
    : { hasConflicts: true, conflicts: STAKING_SAFETY_SPEC.contradictoryRefundRules.map((c) => c.id) }

  const readiness = evaluateStakingActivationReadiness({
    legalCleared: body?.legal_cleared === true,
    providerCleared: body?.provider_cleared === true,
    ownerSignedOff: body?.owner_signed_off === true,
    refundRules,
    gameCategory,
    isSkillBased,
  })

  return {
    dry_run_only: true,
    financial_mutations: 0,
    real_money_staking_active: false,
    luck_games_allowed: false,
    is_luck_game: readiness.luckBlocked,
    refund_conflicts: conflictReport.conflicts,
    readiness,
  }
}

export function rejectRealMoneyStakingActivation(body = {}) {
  assertSkillOnlyGame({
    gameCode: body?.game_code || '',
    displayName: body?.display_name || '',
    category: body?.category || body?.game_category || '',
    isSkillBased: body?.is_skill_based !== false,
  })
  throw bad(
    503,
    'Real-money staking is disabled in this release. Legal/provider clearance and contradictory refund rules remain unresolved.',
  )
}
