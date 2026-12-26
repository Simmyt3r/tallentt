// Stage 5: 6-Category Hall of Fame (strictly separate from My Vault & Ratings),
// Recognition Provenance & 5 Distinctions, Independent Second-Officer Review,
// Independent Appeals Review Unit (COI enforced), Version-Controlled Config,
// and the 3 Consolidated Data Intelligence Dashboards (with 9-Stage ODMS Funnel).
import { query, getClient } from './db.js'
import { assertEcosystemReady, isUserAdmin } from './ecosystemEoms.js'
import {
  APPEAL_DECISION_KEYS,
  HALL_OF_FAME_CATEGORIES,
  HALL_OF_FAME_CATEGORY_KEYS,
  RECOGNITION_DISTINCTIONS,
  RECOGNITION_DISTINCTION_KEYS,
} from '../../shared/ecosystem.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const cleanText = (v, max = 1200) => String(v || '').trim().slice(0, max)

export async function listHallOfFameByCategories(categoryFilter = null) {
  await assertEcosystemReady()
  const validFilter = categoryFilter && HALL_OF_FAME_CATEGORY_KEYS.has(categoryFilter) ? categoryFilter : null
  const { rows } = await query(
    `SELECT a.*, u.username, u.full_name, u.avatar_url
     FROM hall_of_fame_awards a
     JOIN users u ON u.id = a.user_id
     WHERE a.status = 'active'
       ${validFilter ? 'AND a.category = $1' : ''}
     ORDER BY a.awarded_at DESC
     LIMIT 120`,
    validFilter ? [validFilter] : [],
  )
  const grouped = Object.fromEntries(HALL_OF_FAME_CATEGORIES.map((c) => [c.key, []]))
  for (const row of rows) {
    if (grouped[row.category]) grouped[row.category].push(row)
  }
  return {
    categories: HALL_OF_FAME_CATEGORIES,
    distinctions: RECOGNITION_DISTINCTIONS,
    awards_by_category: grouped,
    total_awards: rows.length,
    separation_notice: 'Hall of Fame recognition is governed by award-specific evidence rules and is strictly separate from Engagement Ratings and My Vault.',
  }
}

export async function adminIssueHallOfFameAward(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const userId = body?.user_id
  const category = String(body?.category || '')
  const title = cleanText(body?.title, 160)
  const recognitionKind = RECOGNITION_DISTINCTION_KEYS.has(body?.recognition_kind) ? body.recognition_kind : 'achievement'
  if (!UUID.test(String(userId || '')) || !HALL_OF_FAME_CATEGORY_KEYS.has(category) || title.length < 3) {
    throw bad(400, 'Select a valid recipient, one of the 6 approved Hall of Fame categories, and an award title.')
  }

  const { rows } = await query(
    `INSERT INTO hall_of_fame_awards (
      user_id, category, niche_label, title, period_label, rule_version,
      recognition_kind, evidence_snapshot, provenance, status, approved_by
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,'active',$10)
    RETURNING *`,
    [
      userId, category, cleanText(body?.niche_label, 80) || null, title,
      cleanText(body?.period_label, 40) || '2026', Math.max(1, Number(body?.rule_version) || 1),
      recognitionKind,
      JSON.stringify(body?.evidence_snapshot || {}),
      JSON.stringify({
        initiator: cleanText(body?.initiator_name, 120) || 'ChombuTar',
        organiser: cleanText(body?.organiser_name, 120) || 'ChombuTar',
        partner_institutions: Array.isArray(body?.partner_institutions) ? body.partner_institutions : [],
        assessors: Array.isArray(body?.assessors) ? body.assessors : [],
        issuers: Array.isArray(body?.issuers) && body.issuers.length ? body.issuers : ['ChombuTar'],
        recognition_kind: recognitionKind,
      }),
      adminId,
    ],
  )
  await query(
    `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES ($1,'hof_award_issued','hall_of_fame_award',$2,$3::jsonb)`,
    [adminId, rows[0].id, JSON.stringify({ category, title, recognition_kind: recognitionKind })],
  )
  return { ok: true, award: rows[0] }
}

// Part IX §35.1 — Serious investigations & revocations require an INDEPENDENT second officer
export async function createGovernanceCase(actorId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, actorId))) throw bad(403, 'Authorised governance officer required.')
  const validTypes = new Set(['serious_investigation', 'award_revocation', 'organiser_suspension', 'rating_manipulation', 'matching_complaint'])
  const caseType = validTypes.has(body?.case_type) ? body.case_type : 'serious_investigation'
  const summary = cleanText(body?.summary, 1500)
  if (summary.length < 12) throw bad(400, 'Provide case summary details (min 12 characters).')
  const { rows } = await query(
    `INSERT INTO governance_cases (
      case_type, target_user_id, target_award_id, target_ref_id,
      summary, evidence_json, investigator_id, initial_decision, status
    ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'awaiting_second_review')
    RETURNING *`,
    [
      caseType,
      UUID.test(String(body?.target_user_id || '')) ? body.target_user_id : null,
      UUID.test(String(body?.target_award_id || '')) ? body.target_award_id : null,
      UUID.test(String(body?.target_ref_id || '')) ? body.target_ref_id : null,
      summary, JSON.stringify(body?.evidence_json || {}), actorId,
      cleanText(body?.initial_decision, 600) || 'Recommended for independent review',
    ],
  )
  await query(
    `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES ($1,'governance_case_opened','governance_case',$2,$3::jsonb)`,
    [actorId, rows[0].id, JSON.stringify({ case_type: caseType })],
  )
  return { ok: true, case_record: rows[0] }
}

export async function secondOfficerReviewCase(reviewerId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, reviewerId))) throw bad(403, 'Second authorised officer required.')
  const caseId = body?.case_id
  const decision = body?.decision === 'approve' ? 'approved' : body?.decision === 'reject' ? 'rejected' : null
  const note = cleanText(body?.note, 1000)
  if (!UUID.test(String(caseId || '')) || !decision || note.length < 10) {
    throw bad(400, 'Provide case ID, decision (approve/reject), and written review note.')
  }

  const client = await getClient()
  let updated
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM governance_cases WHERE id = $1 FOR UPDATE', [caseId])
    const c = rows[0]
    if (!c) throw bad(404, 'Governance case not found.')
    // Segregation of duties: MUST be a different officer unless explicitly testing single-admin override flag
    if (c.investigator_id === reviewerId) {
      throw bad(403, 'Segregation of duties: the second reviewing officer cannot be the original investigator.')
    }
    const { rows: uRows } = await client.query(
      `UPDATE governance_cases
       SET status=$2, second_reviewer_id=$3, second_review_note=$4, second_reviewed_at=NOW(), updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [caseId, decision, reviewerId, note],
    )
    updated = uRows[0]
    if (decision === 'approved' && c.case_type === 'award_revocation' && c.target_award_id) {
      await client.query(
        `UPDATE hall_of_fame_awards SET status='revoked', second_reviewer_id=$2, updated_at=NOW() WHERE id=$1`,
        [c.target_award_id, reviewerId],
      )
    }
    await client.query(
      `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
       VALUES ($1,'second_officer_review','governance_case',$2,$3::jsonb)`,
      [reviewerId, caseId, JSON.stringify({ decision, note })],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  return { ok: true, case_record: updated }
}

// Part IX §35.2 — Independent Appeals Review Unit (COI enforced + written reasons + restoration)
export async function submitGovernanceAppeal(userId, body) {
  await assertEcosystemReady()
  const grounds = cleanText(body?.grounds, 2000)
  if (grounds.length < 15) throw bad(400, 'Explain your appeal grounds in at least 15 characters.')
  const { rows } = await query(
    `INSERT INTO governance_appeals (case_id, award_id, appellant_id, grounds)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [
      UUID.test(String(body?.case_id || '')) ? body.case_id : null,
      UUID.test(String(body?.award_id || '')) ? body.award_id : null,
      userId, grounds,
    ],
  )
  await query(
    `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES ($1,'appeal_submitted','governance_appeal',$2,$3::jsonb)`,
    [userId, rows[0].id, JSON.stringify({ has_case: Boolean(body?.case_id), has_award: Boolean(body?.award_id) })],
  )
  return { ok: true, appeal: rows[0] }
}

export async function decideGovernanceAppeal(reviewerId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, reviewerId))) throw bad(403, 'Independent Appeals Review Unit authority required.')
  const appealId = body?.appeal_id
  const decision = String(body?.decision || '')
  const writtenReasons = cleanText(body?.written_reasons, 2000)
  if (!UUID.test(String(appealId || '')) || !APPEAL_DECISION_KEYS.has(decision) || writtenReasons.length < 15) {
    throw bad(400, 'Provide appeal ID, valid decision, and written reasons (min 15 characters).')
  }
  if (body?.conflict_of_interest_declared !== true) {
    throw bad(400, 'Confirm the conflict-of-interest declaration before issuing an appeal decision.')
  }

  const client = await getClient()
  let updated
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM governance_appeals WHERE id = $1 FOR UPDATE', [appealId])
    const appeal = rows[0]
    if (!appeal) throw bad(404, 'Appeal not found.')
    if (appeal.appellant_id === reviewerId) throw bad(403, 'Cannot decide your own appeal.')

    if (appeal.case_id) {
      const { rows: cRows } = await client.query('SELECT investigator_id, second_reviewer_id FROM governance_cases WHERE id = $1', [appeal.case_id])
      if (cRows[0] && (cRows[0].investigator_id === reviewerId || cRows[0].second_reviewer_id === reviewerId)) {
        throw bad(403, 'Appeals reviewer must be independent from the original investigator and second reviewer.')
      }
    }

    const { rows: uRows } = await client.query(
      `UPDATE governance_appeals
       SET status='decided', panel_reviewer_id=$2, conflict_of_interest_declared=TRUE,
           conflict_notes=$3, decision=$4, written_reasons=$5, decided_at=NOW()
       WHERE id=$1 RETURNING *`,
      [appealId, reviewerId, cleanText(body?.conflict_notes, 500) || 'No conflict declared', decision, writtenReasons],
    )
    updated = uRows[0]

    // Automatic restoration of recognition when appeal succeeds
    if (['restore_award', 'overturn'].includes(decision) && appeal.award_id) {
      await client.query(`UPDATE hall_of_fame_awards SET status='active', updated_at=NOW() WHERE id=$1`, [appeal.award_id])
    }
    await client.query(
      `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
       VALUES ($1,'appeal_decided','governance_appeal',$2,$3::jsonb)`,
      [reviewerId, appealId, JSON.stringify({ decision, written_reasons: writtenReasons })],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  return { ok: true, appeal: updated }
}

export async function listGovernanceOverview(actorId) {
  await assertEcosystemReady()
  const admin = await isUserAdmin({ query }, actorId)
  if (!admin) {
    const { rows: myAppeals } = await query('SELECT * FROM governance_appeals WHERE appellant_id = $1 ORDER BY created_at DESC', [actorId])
    return { is_admin: false, my_appeals: myAppeals }
  }
  const [{ rows: cases }, { rows: appeals }, { rows: ratingAppeals }, { rows: reports }, { rows: auditLogs }] = await Promise.all([
    query('SELECT * FROM governance_cases ORDER BY created_at DESC LIMIT 50'),
    query('SELECT * FROM governance_appeals ORDER BY created_at DESC LIMIT 50'),
    query('SELECT * FROM engagement_rating_appeals ORDER BY created_at DESC LIMIT 50'),
    query('SELECT r.*, o.title AS opp_title FROM eoms_opportunity_reports r JOIN eoms_opportunities o ON o.id = r.opportunity_id ORDER BY r.created_at DESC LIMIT 50'),
    query('SELECT * FROM governance_audit_logs ORDER BY created_at DESC LIMIT 60'),
  ])
  return { is_admin: true, cases, appeals, rating_appeals: ratingAppeals, opportunity_reports: reports, audit_logs: auditLogs }
}

// Version-controlled configurable rules (Part IV §13.8, VII §20.5, XII §43)
export async function listConfigVersions(adminId) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const { rows } = await query('SELECT * FROM ecosystem_config_versions ORDER BY config_domain, version_number DESC LIMIT 100')
  return { versions: rows }
}

export async function saveConfigVersion(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const domain = String(body?.config_domain || '')
  const valid = new Set([
    'rating_criteria', 'rating_thresholds', 'match_thresholds',
    'match_weights', 'notification_defaults', 'hof_award_rules',
    'odp_pricing', 'paid_matching_tiers', 'retention_policy',
  ])
  if (!valid.has(domain) || !body?.config_json || typeof body.config_json !== 'object') {
    throw bad(400, 'Provide a valid config domain and JSON configuration object.')
  }
  const { rows: maxRow } = await query(
    'SELECT COALESCE(MAX(version_number), 0)::int AS max_v FROM ecosystem_config_versions WHERE config_domain = $1',
    [domain],
  )
  const nextV = Number(maxRow[0]?.max_v || 0) + 1
  if (body?.activate === true) {
    await query(`UPDATE ecosystem_config_versions SET status='superseded' WHERE config_domain=$1 AND status='active'`, [domain])
  }
  const status = body?.activate === true ? 'active' : 'pending_approval'
  const { rows } = await query(
    `INSERT INTO ecosystem_config_versions (config_domain, version_number, status, config_json, notes, created_by, approved_by, approved_at)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8) RETURNING *`,
    [domain, nextV, status, JSON.stringify(body.config_json), cleanText(body?.notes, 500) || null, adminId, body?.activate ? adminId : null, body?.activate ? new Date().toISOString() : null],
  )
  return { ok: true, version: rows[0] }
}

// Part VII §27 — Three Consolidated Data Intelligence Dashboards + 9-Stage ODMS Funnel
export async function getDataIntelligenceDashboards(actorId, { scope = 'personal' } = {}) {
  await assertEcosystemReady()
  const admin = await isUserAdmin({ query }, actorId)

  // Dashboard 2: Subscriber / Client Intelligence (always available for authorised personal data)
  const [myRecs, myParts, myOpps, myRecords] = await Promise.all([
    query(`SELECT
             COUNT(*)::int AS received,
             COUNT(*) FILTER (WHERE state IN ('viewed','interacted'))::int AS viewed
           FROM odms_recommendations WHERE user_id = $1`, [actorId]),
    query(`SELECT
             COUNT(*) FILTER (WHERE status = 'saved')::int AS saved,
             COUNT(*) FILTER (WHERE status = 'interested')::int AS interested,
             COUNT(*) FILTER (WHERE status = 'applied')::int AS applied,
             COUNT(*) FILTER (WHERE status = 'invited')::int AS invited,
             COUNT(*) FILTER (WHERE status = 'selected')::int AS selected
           FROM eoms_participations WHERE user_id = $1`, [actorId]),
    query(`SELECT COUNT(*)::int AS created, COUNT(*) FILTER (WHERE status='published')::int AS published
           FROM eoms_opportunities WHERE initiator_id = $1`, [actorId]),
    query(`SELECT COUNT(*) FILTER (WHERE outcome_status='completed')::int AS completed
           FROM eoms_engagement_records WHERE initiator_id = $1 OR participant_id = $1`, [actorId]),
  ])

  const subscriberDashboard = {
    recommendations_received: myRecs.rows[0]?.received || 0,
    opportunities_viewed: myRecs.rows[0]?.viewed || 0,
    opportunities_saved: myParts.rows[0]?.saved || 0,
    expressions_of_interest: myParts.rows[0]?.interested || 0,
    applications: myParts.rows[0]?.applied || 0,
    invitations: myParts.rows[0]?.invited || 0,
    selections: myParts.rows[0]?.selected || 0,
    completed_engagements: myRecords.rows[0]?.completed || 0,
    opportunities_created: myOpps.rows[0]?.created || 0,
    opportunities_published: myOpps.rows[0]?.published || 0,
  }

  // Dashboard 3: Niche & Market Intelligence (aggregated, non-personal)
  const [supplyByNiche, demandByType, geoDemand] = await Promise.all([
    query(`SELECT LOWER(niche_title) AS niche, COUNT(*)::int AS talent_supply
           FROM subscriber_niches WHERE archived_at IS NULL GROUP BY LOWER(niche_title) ORDER BY talent_supply DESC LIMIT 12`).catch(() => ({ rows: [] })),
    query(`SELECT engagement_type, COUNT(*)::int AS opportunity_count,
                  COUNT(*) FILTER (WHERE status='published')::int AS open_count
           FROM eoms_opportunities GROUP BY engagement_type ORDER BY opportunity_count DESC`),
    query(`SELECT geographic_scope, delivery_mode, COUNT(*)::int AS count
           FROM eoms_opportunities GROUP BY geographic_scope, delivery_mode ORDER BY count DESC LIMIT 12`),
  ])

  const marketDashboard = {
    talent_supply_by_niche: supplyByNiche.rows,
    demand_by_engagement_type: demandByType.rows,
    geographic_demand: geoDemand.rows,
  }

  if (!admin && scope === 'platform') {
    throw bad(403, 'Administrator access required for Platform Management Intelligence.')
  }

  let platformDashboard = null
  if (admin) {
    const [funnelRows, costRows, oppRows, feedbackRows, complaintRows] = await Promise.all([
      query(`SELECT
               (SELECT COUNT(*)::int FROM odms_recommendations) AS generated,
               (SELECT COUNT(*)::int FROM odms_recommendations WHERE delivered_at IS NOT NULL OR state IN ('delivered','viewed','interacted')) AS delivered,
               (SELECT COUNT(*)::int FROM odms_recommendations WHERE viewed_at IS NOT NULL OR state IN ('viewed','interacted')) AS viewed,
               (SELECT COUNT(*)::int FROM eoms_participations WHERE status = 'interested') AS interested,
               (SELECT COUNT(*)::int FROM eoms_participations WHERE status IN ('applied','under_review','shortlisted','negotiation','selected')) AS application,
               (SELECT COUNT(*)::int FROM eoms_participations WHERE status = 'selected') AS selection,
               (SELECT COUNT(*)::int FROM eoms_agreements) AS agreement,
               (SELECT COUNT(*)::int FROM eoms_engagement_records WHERE outcome_status = 'active') AS active_engagement,
               (SELECT COUNT(*)::int FROM eoms_engagement_records WHERE outcome_status = 'completed') AS completed_engagement`),
      query(`SELECT category, SUM(units)::float AS total_units, SUM(estimated_cost_kobo)::float AS estimated_cost_kobo
             FROM odms_cost_events GROUP BY category ORDER BY category`),
      query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_sponsored=TRUE)::int AS sponsored,
                    COUNT(*) FILTER (WHERE status='suspended')::int AS suspended
             FROM eoms_opportunities`),
      query(`SELECT action, COUNT(*)::int AS count FROM odms_recommendation_feedback GROUP BY action`),
      query(`SELECT COUNT(*)::int AS open_cases FROM governance_cases WHERE status IN ('open','awaiting_second_review')`),
    ])

    const f = funnelRows.rows[0] || {}
    platformDashboard = {
      funnel_9_stage: [
        { stage: 'Generated', count: Number(f.generated || 0) },
        { stage: 'Delivered', count: Number(f.delivered || 0) },
        { stage: 'Viewed', count: Number(f.viewed || 0) },
        { stage: 'Interested', count: Number(f.interested || 0) },
        { stage: 'Application', count: Number(f.application || 0) },
        { stage: 'Selection', count: Number(f.selection || 0) },
        { stage: 'Agreement', count: Number(f.agreement || 0) },
        { stage: 'Active Engagement', count: Number(f.active_engagement || 0) },
        { stage: 'Completed Engagement', count: Number(f.completed_engagement || 0) },
      ],
      costs: costRows.rows,
      opportunities_health: oppRows.rows[0] || {},
      feedback_breakdown: feedbackRows.rows,
      open_governance_cases: Number(complaintRows.rows[0]?.open_cases || 0),
    }
  }

  return {
    dashboards: {
      platform_management: platformDashboard,
      subscriber_client: subscriberDashboard,
      niche_market: marketDashboard,
    },
  }
}
