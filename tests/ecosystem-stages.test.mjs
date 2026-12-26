import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  HALL_OF_FAME_CATEGORIES,
  OPPORTUNITY_STATUSES,
  PARTICIPATION_STATUSES,
  PERMISSION_DOMAINS,
  RATING_CRITERIA,
  RECOGNITION_DISTINCTIONS,
  classifyRatingDisplay,
  computeWeightedRating,
} from '../shared/ecosystem.js'

test('all 11 engagement rating matrices sum to 100 and include separate investment & partnership branches', () => {
  const keys = Object.keys(RATING_CRITERIA)
  assert.equal(keys.length, 11)
  for (const type of keys) {
    const directions = Object.entries(RATING_CRITERIA[type])
    assert.ok(directions.length >= 1, `${type} must have at least one direction`)
    for (const [dir, def] of directions) {
      const sum = def.criteria.reduce((acc, c) => acc + c.weight, 0)
      assert.equal(sum, 100, `${type}.${dir} weights must sum to 100, got ${sum}`)
    }
  }
  assert.ok(RATING_CRITERIA.investment_partnership.recipient_rates_investor)
  assert.ok(RATING_CRITERIA.investment_partnership.investor_rates_recipient)
  assert.ok(RATING_CRITERIA.investment_partnership.partner_rates_partner)
})

test('weighted rating calculation and configurable sample threshold display rules work', () => {
  const res = computeWeightedRating('paid_booking', 'client_rates_talent', {
    service_quality: 5,
    requirements_fulfilment: 4,
    professionalism: 5,
    timeliness: 4,
    communication: 3,
  })
  // 5*0.35 + 4*0.25 + 5*0.15 + 4*0.15 + 3*0.10 = 1.75 + 1.00 + 0.75 + 0.60 + 0.30 = 4.40
  assert.equal(res.overall, 4.4)
  assert.equal(classifyRatingDisplay(2, 4.9).mode, 'count_only')
  assert.equal(classifyRatingDisplay(2, 4.9).average, null)
  assert.equal(classifyRatingDisplay(4, 4.5).mode, 'low_sample')
  assert.equal(classifyRatingDisplay(5, 4.5).mode, 'normal')
})

test('spec structural counts match approved architecture', () => {
  assert.equal(OPPORTUNITY_STATUSES.length, 10)
  assert.equal(PARTICIPATION_STATUSES.length, 12)
  assert.equal(PERMISSION_DOMAINS.length, 9)
  assert.equal(HALL_OF_FAME_CATEGORIES.length, 6)
  assert.equal(RECOGNITION_DISTINCTIONS.length, 5)
})

test('full Stages 1–5 end-to-end integration on embedded PostgreSQL (PGlite)', async () => {
  const { query } = await import('../api/_lib/db.js')
  const {
    createOpportunity,
    getOpportunityDetail,
    recordParticipationAction,
    updateOpportunityStatus,
    autoCloseExpiredOpportunities,
    createOrganiserAccount,
  } = await import('../api/_lib/ecosystemEoms.js')
  const {
    createProgramme,
    updateProgrammeWithHistory,
    listGlobalCalendarEvents,
  } = await import('../api/_lib/ecosystemProgrammes.js')
  const {
    submitEngagementRating,
    getUserRatingSummary,
  } = await import('../api/_lib/ecosystemRatings.js')
  const {
    getMyMatches,
    saveMatchingPreferences,
    recordMatchFeedback,
    saveNotificationSettings,
    getNotificationSettings,
  } = await import('../api/_lib/ecosystemOdms.js')
  const {
    adminIssueHallOfFameAward,
    listHallOfFameByCategories,
    createGovernanceCase,
    secondOfficerReviewCase,
    submitGovernanceAppeal,
    decideGovernanceAppeal,
    getDataIntelligenceDashboards,
  } = await import('../api/_lib/ecosystemGovernance.js')
  const { getVaultRoom } = await import('../api/_lib/stageVault.js')

  // Ensure ecosystem migration is applied cleanly
  const migSql = readFileSync(new URL('../db/patch-ecosystem-2026-12.sql', import.meta.url), 'utf8')
  const stripped = migSql.replace(/\bBEGIN\s*;/i, '').replace(/COMMIT\s*;\s*$/i, '')
  await query(stripped)

  // Seed users: admin1, admin2 (independent second officer), admin3 (independent appeals reviewer), talent1
  const seedUser = async (email, username, name, isAdmin = false) => {
    const { rows } = await query(
      `INSERT INTO users (email, password_hash, username, full_name, role, is_admin, country, location)
       VALUES ($1, 'hash', $2, $3, 'dual', $4, 'Nigeria', 'Lagos')
       ON CONFLICT (email) DO UPDATE SET is_admin = EXCLUDED.is_admin
       RETURNING id`,
      [email, username, name, isAdmin],
    )
    return rows[0].id
  }
  const admin1 = await seedUser('eco-a1@test.local', 'ecoadmin1', 'Admin One', true)
  const admin2 = await seedUser('eco-a2@test.local', 'ecoadmin2', 'Admin Two', true)
  const admin3 = await seedUser('eco-a3@test.local', 'ecoadmin3', 'Admin Three', true)
  const talent = await seedUser('eco-t1@test.local', 'ecotalent1', 'Talent One', false)

  // STAGE 1: EOMS Opportunity + linked engagement + participation + completion + auto-close
  const oppRes = await createOpportunity(admin1, {
    title: 'Lagos Film Score Booking',
    engagement_type: 'paid_booking',
    description: 'Compose score for short documentary.',
    visibility: 'public',
    initiation_channel: 'chombutar',
    initiator_role: 'chombutar',
    required_niches: ['Music'],
    required_skills: ['Composition'],
    location_label: 'Lagos',
    delivery_mode: 'hybrid',
    publish_now: true,
  })
  const oppId = oppRes.opportunity.id
  assert.equal(oppRes.opportunity.status, 'published')

  await recordParticipationAction(talent, { opportunity_id: oppId, action: 'save' })
  await recordParticipationAction(talent, { opportunity_id: oppId, action: 'express_interest' })
  await recordParticipationAction(talent, { opportunity_id: oppId, action: 'apply', cover_note: 'I can deliver this!' })
  await assert.rejects(() => recordParticipationAction(talent, { opportunity_id: oppId, action: 'apply' }), /already applied/i)

  await updateOpportunityStatus(admin1, { opportunity_id: oppId, status: 'active' })
  await updateOpportunityStatus(admin1, { opportunity_id: oppId, status: 'completed' })

  const detail = await getOpportunityDetail(admin1, oppId)
  assert.equal(detail.engagement_records.length, 1)
  const recordId = detail.engagement_records[0].id

  // Auto-close expired deadline check
  const expiredOpp = await createOpportunity(admin1, {
    title: 'Expired Audition',
    engagement_type: 'audition_tryout',
    closes_at: new Date(Date.now() - 3600000).toISOString(),
    publish_now: true,
  })
  const closedCount = await autoCloseExpiredOpportunities()
  assert.ok(closedCount >= 1)
  const expiredDetail = await getOpportunityDetail(admin1, expiredOpp.opportunity.id)
  assert.equal(expiredDetail.opportunity.status, 'applications_closed')
  await assert.rejects(
    () => updateOpportunityStatus(admin1, { opportunity_id: expiredOpp.opportunity.id, status: 'published', reason: 'hi' }),
    /reason/i,
  )

  // External organiser account starts pending with NO auto recognition authority
  const orgRes = await createOrganiserAccount(talent, { organisation_name: 'Lagos Creative Hub' })
  assert.equal(orgRes.organiser.status, 'pending')
  assert.equal(orgRes.organiser.can_issue_chombutar_recognition, false)

  // STAGE 2: Programme & Global Calendar sync + pricing disclosure + cancellation history
  await assert.rejects(
    () => createProgramme(admin1, { title: 'Paid Summit', ownership_model: 'chombutar_owned', is_paid: true, fee_amount_kobo: 500000 }),
    /disclose pricing/i,
  )
  const progRes = await createProgramme(admin1, {
    title: 'ChombuTar Creators Summit 2026',
    ownership_model: 'chombutar_owned',
    status: 'open_for_registration',
    geographic_scope: 'continental',
    delivery_mode: 'hybrid',
    is_paid: true,
    fee_amount_kobo: 500000,
    pricing_disclosure: 'Refundable up to 7 days before start.',
  })
  const cal = await listGlobalCalendarEvents({ geographic_scope: 'continental' })
  assert.ok(cal.events.some((e) => e.programme_id === progRes.programme.id))
  const cancelledProg = await updateProgrammeWithHistory(admin1, {
    programme_id: progRes.programme.id,
    status: 'cancelled',
    reason: 'Venue maintenance reschedule required.',
  })
  assert.equal(cancelledProg.programme.status, 'cancelled')

  // STAGE 3: Blind reciprocal rating confidentiality (hidden until BOTH submit)
  const r1 = await submitEngagementRating(admin1, {
    engagement_record_id: recordId,
    role_direction: 'client_rates_talent',
    criteria_scores: { service_quality: 5, requirements_fulfilment: 5, professionalism: 5, timeliness: 5, communication: 5 },
    comment: 'Superb composition delivered ahead of schedule.',
  })
  assert.match(r1.confidentiality, /remains hidden/i)
  const hiddenSummary = await getUserRatingSummary(talent, talent)
  assert.equal(hiddenSummary.by_type.length, 0) // MUST still be blind!

  const r2 = await submitEngagementRating(talent, {
    engagement_record_id: recordId,
    role_direction: 'talent_rates_client',
    criteria_scores: { payment_fulfilment: 5, clarity_of_requirements: 4, professionalism_respect: 5, communication: 5, client_timeliness: 4 },
    comment: 'Clear brief and prompt escrow release.',
  })
  assert.match(r2.confidentiality, /now revealed/i)
  const revealedSummary = await getUserRatingSummary(talent, talent)
  assert.equal(revealedSummary.by_type.length, 1)
  assert.equal(revealedSummary.by_type[0].engagement_type, 'paid_booking')
  assert.equal(revealedSummary.by_type[0].mode, 'count_only') // 1 rating -> count only!

  // STAGE 4: ODMS matching, no public %, feedback, notification settings
  await createOpportunity(admin1, {
    title: 'Music Producer Needed',
    engagement_type: 'paid_booking',
    required_niches: ['Music'],
    required_skills: ['Composition'],
    location_label: 'Lagos',
    delivery_mode: 'hybrid',
    publish_now: true,
  })
  await saveMatchingPreferences(talent, {
    preferred_niches: ['Music'],
    preferred_skills: ['Composition'],
    preferred_engagement_types: ['paid_booking'],
    preferred_location: 'Lagos',
  })
  const matches = await getMyMatches(talent, { refresh: '1' })
  const allMatchItems = [
    ...matches.sections.best_matches,
    ...matches.sections.new_matches,
    ...matches.sections.adjacent_opportunities,
    ...matches.sections.discovery,
  ]
  assert.ok(allMatchItems.length >= 1)
  for (const m of allMatchItems) {
    assert.equal('internal_score' in m, false, 'Public match payload must NEVER expose internal percentage score!')
    assert.ok(['eligible', 'eligibility_not_confirmed', 'not_eligible'].includes(m.eligibility_status))
  }
  await recordMatchFeedback(talent, {
    recommendation_id: allMatchItems[0].recommendation_id,
    opportunity_id: allMatchItems[0].opportunity_id,
    action: 'interested',
  })
  await saveNotificationSettings(talent, {
    time_zone: 'Africa/Lagos',
    quiet_hours_enabled: true,
    quiet_hours_start: '23:00',
    quiet_hours_end: '06:30',
    deadline_offsets: ['7d', '24h'],
  })
  const nSettings = await getNotificationSettings(talent)
  assert.equal(nSettings.settings.quiet_hours_start, '23:00')

  // STAGE 5: Open-by-default My Vault, 6-category HoF, Segregation of Duties & Appeals Restoration
  const vaultView = await getVaultRoom(admin1, 'ecotalent1')
  assert.equal(vaultView.privacy.visibility, 'public') // Open by default!

  const awardRes = await adminIssueHallOfFameAward(admin1, {
    user_id: talent,
    category: 'special_honours',
    title: 'Pioneer Composer Honour',
    recognition_kind: 'institutional_recognition',
    partner_institutions: ['Lagos Music Academy'],
  })
  const awardId = awardRes.award.id
  const hof = await listHallOfFameByCategories('special_honours')
  assert.ok(hof.awards_by_category.special_honours.some((a) => a.id === awardId))

  const caseRes = await createGovernanceCase(admin1, {
    case_type: 'award_revocation',
    target_user_id: talent,
    target_award_id: awardId,
    summary: 'Audit review of institutional documentation.',
  })
  const caseId = caseRes.case_record.id

  // Same officer MUST be blocked from second-reviewing own case
  await assert.rejects(
    () => secondOfficerReviewCase(admin1, { case_id: caseId, decision: 'approve', note: 'Self approval attempt.' }),
    /segregation of duties/i,
  )
  await secondOfficerReviewCase(admin2, { case_id: caseId, decision: 'approve', note: 'Independently reviewed documentation.' })

  // Appeal requires independent reviewer (neither admin1 nor admin2) + COI declaration
  const appealRes = await submitGovernanceAppeal(talent, {
    case_id: caseId,
    award_id: awardId,
    grounds: 'Additional authenticated certificate supplied from partner institution.',
  })
  await assert.rejects(
    () => decideGovernanceAppeal(admin1, { appeal_id: appealRes.appeal.id, decision: 'restore_award', conflict_of_interest_declared: true, written_reasons: 'Attempted non-independent review.' }),
    /independent/i,
  )
  await decideGovernanceAppeal(admin3, {
    appeal_id: appealRes.appeal.id,
    decision: 'restore_award',
    conflict_of_interest_declared: true,
    written_reasons: 'Verified partner certificate confirms award eligibility.',
  })
  const hofRestored = await listHallOfFameByCategories('special_honours')
  assert.ok(hofRestored.awards_by_category.special_honours.some((a) => a.id === awardId))

  // 3 Data Intelligence Dashboards + 9-stage funnel
  const intel = await getDataIntelligenceDashboards(admin1, { scope: 'platform' })
  assert.equal(intel.dashboards.platform_management.funnel_9_stage.length, 9)
  assert.ok(intel.dashboards.subscriber_client)
  assert.ok(intel.dashboards.niche_market)
})
