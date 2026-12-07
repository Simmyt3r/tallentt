// Task 16: Non-financial Staking Safety specification.
// Real-money staking MUST remain inactive until legal/provider clearance and
// contradictory refund rules are resolved. Luck games are strictly prohibited.

export const REAL_MONEY_STAKING_ACTIVE = false
export const LUCK_GAMES_ALLOWED = false

export const PROHIBITED_LUCK_CATEGORIES = Object.freeze([
  'luck',
  'chance',
  'dice_gamble',
  'slot',
  'slots',
  'roulette',
  'coin_flip',
  'wheel_of_fortune',
  'lottery',
  'raffle',
  'crash_game',
  'crash',
  'keno',
  'bingo_cash',
])

export const ALLOWED_SKILL_CATEGORIES = Object.freeze([
  'chess',
  'draughts',
  'ludo',
  'word_games',
  'ayo',
  'physical_stage',
  'live_stage',
])

export const CONTRADICTORY_REFUND_MATRIX = Object.freeze([
  {
    id: 'disconnect_forfeit_vs_full_refund',
    description:
      'Rule A forfeits stake on disconnect timeout while Rule B promises full refund to disconnected player.',
    resolved: false,
  },
  {
    id: 'mutual_draw_full_refund_vs_platform_fee_retention',
    description:
      'Rule A guarantees 100% refund on mutual draw while Rule B deducts non-refundable platform commission.',
    resolved: false,
  },
  {
    id: 'pre_start_cancel_vs_lock_forfeiture',
    description:
      'Rule A allows free pre-start cancellation while Rule B locks deposit against walkover penalty.',
    resolved: false,
  },
])

export const STAKING_SAFETY_SPEC = Object.freeze({
  version: '2026-12-non-financial-spec',
  realMoneyStakingActive: REAL_MONEY_STAKING_ACTIVE,
  luckGamesAllowed: LUCK_GAMES_ALLOWED,
  prohibitedGameCategories: PROHIBITED_LUCK_CATEGORIES,
  allowedSkillCategories: ALLOWED_SKILL_CATEGORIES,
  blockingRequirements: Object.freeze([
    {
      code: 'legal_and_provider_clearance_pending',
      label: 'Written legal and payment-provider clearance required before activation',
      resolved: false,
    },
    {
      code: 'contradictory_refund_rules_unresolved',
      label: 'Contradictory refund rules across disconnect, draw, and pre-start cancel must be resolved',
      resolved: false,
    },
    {
      code: 'owner_signoff_required',
      label: 'Explicit owner production activation sign-off pending',
      resolved: false,
    },
  ]),
  contradictoryRefundRules: CONTRADICTORY_REFUND_MATRIX,
})

export function isLuckGameCategory(value) {
  const clean = String(value || '').trim().toLowerCase()
  if (!clean) return false
  return PROHIBITED_LUCK_CATEGORIES.some(
    (term) => clean === term || clean.includes(`:${term}`) || clean.includes(`_${term}`) || clean.startsWith(`${term}_`),
  )
}

export function evaluateRefundRuleConflicts(rules = {}) {
  const conflicts = []
  if (rules.disconnect_behavior === 'forfeit' && rules.refund_on_disconnect === 'full_refund') {
    conflicts.push('disconnect_forfeit_vs_full_refund')
  }
  if (rules.draw_behavior === 'full_refund' && rules.retain_platform_fee_on_draw === true) {
    conflicts.push('mutual_draw_full_refund_vs_platform_fee_retention')
  }
  if (rules.pre_start_cancel === 'refund_all' && rules.cancel_after_lock === 'forfeit_deposit') {
    conflicts.push('pre_start_cancel_vs_lock_forfeiture')
  }
  return {
    hasConflicts: conflicts.length > 0,
    conflicts,
  }
}

export function evaluateStakingActivationReadiness({
  legalCleared = false,
  providerCleared = false,
  ownerSignedOff = false,
  refundRules = null,
  gameCategory = 'chess',
  isSkillBased = true,
} = {}) {
  const luckBlocked = !isSkillBased || isLuckGameCategory(gameCategory)
  const refundEval = refundRules
    ? evaluateRefundRuleConflicts(refundRules)
    : { hasConflicts: true, conflicts: CONTRADICTORY_REFUND_MATRIX.map((c) => c.id) }

  const blockers = []
  if (luckBlocked) blockers.push('luck_games_prohibited')
  if (!legalCleared || !providerCleared) blockers.push('legal_and_provider_clearance_pending')
  if (refundEval.hasConflicts) blockers.push('contradictory_refund_rules_unresolved')
  if (!ownerSignedOff) blockers.push('owner_signoff_required')

  return {
    realMoneyStakingActive: REAL_MONEY_STAKING_ACTIVE,
    // Fail-closed: cannot activate real-money staking in current build regardless of flags
    activatableInCurrentRelease: false,
    specCompliantForFutureReview: blockers.length === 0,
    luckBlocked,
    refundConflicts: refundEval.conflicts,
    blockers,
  }
}
