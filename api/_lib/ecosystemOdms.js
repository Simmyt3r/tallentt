// Stage 4: Central ODMS (two-entry-point, two-stage matching engine), My Matches (5 sections),
// Contextual Recommendations (Showroom, Bentofield, Hits & Vibes), 3-Level Preferences,
// 6 Feedback Actions, Unified Notification Settings, Deadline Reminders, Audits & Cost Monitoring.
import { query } from './db.js'
import { assertEcosystemReady, autoCloseExpiredOpportunities } from './ecosystemEoms.js'
import { ensureHomeSubscriberSchema } from './homeSubscriberGallery.js'
import { notifyUser } from './notifications.js'
import {
  DEADLINE_REMINDER_OFFSETS,
  DEFAULT_MATCH_THRESHOLDS,
  MATCH_CATEGORY_LABELS,
  MATCH_FEEDBACK_KEYS,
  ODMS_NOTIFICATION_CATEGORIES,
  RESERVED_DECISION_DEFAULTS,
  categorizeMatchScore,
} from '../../shared/ecosystem.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const cleanText = (v, max = 500) => String(v || '').trim().slice(0, max)
const cleanArray = (v, max = 20) =>
  Array.isArray(v) ? [...new Set(v.map((x) => cleanText(x, 80)).filter(Boolean))].slice(0, max) : []

const normalizeToken = (v) => String(v || '').trim().toLowerCase()

const TRAFFIC_EVENT_TYPES = new Set([
  'presented',
  'click',
  'interface_visit',
  'content_view',
  'repeat_visit',
  'engagement_action',
  'conversion',
])
const TRAFFIC_SURFACES = new Set(['my_matches', 'showroom', 'bentofield', 'vibes'])

const HOST_INTERFACE_MAP = {
  collaboration: { host_interface: 'showroom', host_label: 'Showroom', host_path: '/showroom' },
  audition_tryout: { host_interface: 'showroom', host_label: 'Showroom', host_path: '/showroom' },
  exhibition_showcase: { host_interface: 'showroom', host_label: 'Showroom', host_path: '/showroom' },
  paid_booking: { host_interface: 'bentofield', host_label: 'Bentofield', host_path: '/bento' },
  hire: { host_interface: 'bentofield', host_label: 'Bentofield', host_path: '/bento' },
  sponsorship: { host_interface: 'bentofield', host_label: 'Bentofield', host_path: '/bento' },
  investment_partnership: { host_interface: 'bentofield', host_label: 'Bentofield', host_path: '/bento' },
  mentor_coaching: { host_interface: 'vibes', host_label: 'Hits & Vibes', host_path: '/vibes' },
  workshop_masterclass: { host_interface: 'vibes', host_label: 'Hits & Vibes', host_path: '/vibes' },
  post_challenge: { host_interface: 'vibes', host_label: 'Hits & Vibes', host_path: '/vibes' },
  volunteer_exposure: { host_interface: 'vibes', host_label: 'Hits & Vibes', host_path: '/vibes' },
}

export function resolveHostInterface(engagementType, sourceGateway = null) {
  if (sourceGateway === 'showroom') return { host_interface: 'showroom', host_label: 'Showroom', host_path: '/showroom' }
  if (sourceGateway === 'bentofield') return { host_interface: 'bentofield', host_label: 'Bentofield', host_path: '/bento' }
  if (sourceGateway === 'hits_vibes' || sourceGateway === 'vibes') return { host_interface: 'vibes', host_label: 'Hits & Vibes', host_path: '/vibes' }
  return HOST_INTERFACE_MAP[engagementType] || { host_interface: 'showroom', host_label: 'Showroom', host_path: '/showroom' }
}

let trafficSchemaPromise = null
export async function ensureOdmsTrafficSchema() {
  if (trafficSchemaPromise) return trafficSchemaPromise
  trafficSchemaPromise = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS odms_traffic_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID,
          opportunity_id UUID,
          recommendation_id UUID,
          event_type TEXT NOT NULL,
          source_surface TEXT NOT NULL DEFAULT 'my_matches',
          target_surface TEXT NOT NULL DEFAULT 'showroom',
          view_duration_seconds INT NOT NULL DEFAULT 0,
          is_repeat_visit BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_odms_traffic_target ON odms_traffic_events (target_surface, event_type, created_at DESC)`)
      return true
    } catch {
      trafficSchemaPromise = null
      return false
    }
  })()
  return trafficSchemaPromise
}

export async function recordMatchTrafficEvent(userId, payload = {}) {
  const ready = await ensureOdmsTrafficSchema()
  if (!ready) return { recorded: false }
  const eventType = String(payload.event_type || '').trim().toLowerCase()
  if (!TRAFFIC_EVENT_TYPES.has(eventType)) throw bad(400, 'Unsupported match traffic event type.')
  const sourceSurface = TRAFFIC_SURFACES.has(String(payload.source_surface || 'my_matches').toLowerCase())
    ? String(payload.source_surface || 'my_matches').toLowerCase()
    : 'my_matches'
  const targetSurface = TRAFFIC_SURFACES.has(String(payload.target_surface || 'showroom').toLowerCase())
    ? String(payload.target_surface || 'showroom').toLowerCase()
    : 'showroom'
  const opportunityId = payload.opportunity_id && UUID.test(String(payload.opportunity_id)) ? payload.opportunity_id : null
  const recommendationId = payload.recommendation_id && UUID.test(String(payload.recommendation_id)) ? payload.recommendation_id : null
  const duration = Math.max(0, Math.min(36000, Math.round(Number(payload.view_duration_seconds || 0))))
  let isRepeat = Boolean(payload.repeat_visit)
  if (!isRepeat && userId && UUID.test(String(userId)) && (eventType === 'interface_visit' || eventType === 'content_view')) {
    const { rows: prev } = await query(
      `SELECT 1 FROM odms_traffic_events WHERE user_id = $1 AND target_surface = $2 AND event_type = $3 LIMIT 1`,
      [userId, targetSurface, eventType],
    )
    isRepeat = prev.length > 0
  }
  await query(
    `INSERT INTO odms_traffic_events
       (user_id, opportunity_id, recommendation_id, event_type, source_surface, target_surface, view_duration_seconds, is_repeat_visit)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [userId && UUID.test(String(userId)) ? userId : null, opportunityId, recommendationId, eventType, sourceSurface, targetSurface, duration, isRepeat],
  )
  return { recorded: true, repeat_visit: isRepeat }
}

export async function getMatchTrafficAnalytics(userId, { scope = 'personal' } = {}) {
  const ready = await ensureOdmsTrafficSchema()
  if (!ready) return { scope, by_surface: [], totals: { presented: 0, clicks: 0, interface_visits: 0, content_views: 0, avg_view_seconds: 0, repeat_visits: 0, engagement_actions: 0, conversions: 0 } }

  let isAdmin = false
  if (userId && UUID.test(String(userId))) {
    const { rows } = await query('SELECT is_admin FROM users WHERE id = $1 LIMIT 1', [userId])
    isAdmin = Boolean(rows[0]?.is_admin)
  }
  const usePlatformScope = scope === 'platform' && isAdmin
  const where = usePlatformScope ? '' : 'WHERE user_id = $1'
  const params = usePlatformScope ? [] : [userId]

  const { rows } = await query(
    `SELECT
       target_surface AS surface,
       COUNT(*) FILTER (WHERE event_type = 'presented')::int AS presented,
       COUNT(*) FILTER (WHERE event_type = 'click')::int AS clicks,
       COUNT(*) FILTER (WHERE event_type = 'interface_visit')::int AS interface_visits,
       COUNT(*) FILTER (WHERE event_type = 'content_view')::int AS content_views,
       COALESCE(AVG(NULLIF(view_duration_seconds, 0)), 0)::numeric(10,1) AS avg_view_seconds,
       COUNT(*) FILTER (WHERE is_repeat_visit = TRUE OR event_type = 'repeat_visit')::int AS repeat_visits,
       COUNT(*) FILTER (WHERE event_type = 'engagement_action')::int AS engagement_actions,
       COUNT(*) FILTER (WHERE event_type = 'conversion')::int AS conversions
     FROM odms_traffic_events
     ${where}
     GROUP BY target_surface
     ORDER BY target_surface`,
    params,
  )

  const totals = rows.reduce(
    (acc, r) => {
      acc.presented += Number(r.presented || 0)
      acc.clicks += Number(r.clicks || 0)
      acc.interface_visits += Number(r.interface_visits || 0)
      acc.content_views += Number(r.content_views || 0)
      acc.repeat_visits += Number(r.repeat_visits || 0)
      acc.engagement_actions += Number(r.engagement_actions || 0)
      acc.conversions += Number(r.conversions || 0)
      return acc
    },
    { presented: 0, clicks: 0, interface_visits: 0, content_views: 0, repeat_visits: 0, engagement_actions: 0, conversions: 0 },
  )

  return {
    scope: usePlatformScope ? 'platform' : 'personal',
    by_surface: rows.map((r) => ({ ...r, avg_view_seconds: Number(r.avg_view_seconds || 0) })),
    totals,
  }
}

export async function getActiveMatchThresholds(db = { query }) {
  try {
    const { rows } = await db.query(
      `SELECT version_number, config_json FROM ecosystem_config_versions
       WHERE config_domain = 'match_thresholds' AND status = 'active'
       ORDER BY version_number DESC LIMIT 1`,
    )
    if (rows[0]?.config_json) {
      return { version: rows[0].version_number, ...DEFAULT_MATCH_THRESHOLDS, ...rows[0].config_json }
    }
  } catch {
    // Use configurable default
  }
  return { version: 1, ...DEFAULT_MATCH_THRESHOLDS }
}

// Separate mandatory Eligibility (pass/fail) from Suitability score (Part VII §20.3)
function evaluateMatch(userProfile, prefs, opp, thresholds) {
  const userNiches = new Set([
    ...(userProfile.niches || []),
    ...(prefs?.preferred_niches || []),
  ].map(normalizeToken).filter(Boolean))
  const userSkills = new Set([
    ...(userProfile.skills || []),
    ...(prefs?.preferred_skills || []),
  ].map(normalizeToken).filter(Boolean))
  const oppNiches = (opp.required_niches || []).map(normalizeToken).filter(Boolean)
  const oppSkills = (opp.required_skills || []).map(normalizeToken).filter(Boolean)
  const eligRules = opp.eligibility_rules || {}

  const reasons = []
  let eligibilityStatus = 'eligible'

  // Mandatory eligibility checks (suitability can NEVER override failed eligibility!)
  if (eligRules.verified_required === true && !userProfile.has_verified_role) {
    eligibilityStatus = 'not_eligible'
    reasons.push('Requires a verified role or credential.')
  } else if (eligRules.country && userProfile.country && normalizeToken(eligRules.country) !== normalizeToken(userProfile.country)) {
    eligibilityStatus = 'not_eligible'
    reasons.push(`Restricted to ${eligRules.country}.`)
  } else if (eligRules.country && !userProfile.country) {
    eligibilityStatus = 'eligibility_not_confirmed'
    reasons.push(`Confirm your country to verify eligibility (${eligRules.country}).`)
  } else if (oppNiches.length > 0 && userNiches.size === 0) {
    eligibilityStatus = 'eligibility_not_confirmed'
    reasons.push('Add registered niches to confirm exact eligibility.')
  }

  // Stage 2: Suitability ranking (internal score only — NO public percentages exposed!)
  let score = 25 // baseline discovery floor
  if (oppNiches.length > 0) {
    const matchedNiches = oppNiches.filter((n) => [...userNiches].some((un) => un.includes(n) || n.includes(un)))
    if (matchedNiches.length > 0) {
      score += Math.min(35, matchedNiches.length * 20)
      reasons.push(`Matches your niche: ${matchedNiches[0]}`)
    }
  } else if (userNiches.size > 0) {
    score += 15
  }

  if (oppSkills.length > 0) {
    const matchedSkills = oppSkills.filter((s) => [...userSkills].some((us) => us.includes(s) || s.includes(us)))
    if (matchedSkills.length > 0) {
      score += Math.min(25, matchedSkills.length * 12)
      reasons.push(`Matches skill: ${matchedSkills[0]}`)
    }
  }

  const prefTypes = new Set(prefs?.preferred_engagement_types || [])
  if (prefTypes.has(opp.engagement_type)) {
    score += 12
    reasons.push('Matches your preferred engagement type')
  }

  const prefModes = new Set(prefs?.delivery_modes || ['physical', 'virtual', 'hybrid'])
  if (prefModes.has(opp.delivery_mode) || opp.delivery_mode === 'virtual') {
    score += 8
    reasons.push(`Compatible delivery mode (${opp.delivery_mode})`)
  }

  if (opp.location_label && userProfile.location && normalizeToken(opp.location_label).includes(normalizeToken(userProfile.location))) {
    score += 10
    reasons.push(`Location match: ${opp.location_label}`)
  }

  if (prefs?.availability_status === 'available') {
    score += 5
  }

  // Note: Paid promotion NEVER inflates organic suitability score (Part VII §26.1)!
  const capped = Math.min(100, Math.max(0, score))
  const matchCategory = categorizeMatchScore(capped, thresholds)

  let section = 'discovery'
  const ageMs = Date.now() - new Date(opp.published_at || opp.created_at).getTime()
  if (eligibilityStatus === 'eligible' && (matchCategory === 'excellent' || matchCategory === 'strong')) {
    section = ageMs < 48 * 3600000 ? 'new_matches' : 'best_matches'
  } else if (matchCategory === 'relevant') {
    section = 'adjacent_opportunities'
  }

  if (reasons.length === 0) {
    reasons.push('Recommended based on active engagement discovery.')
  }

  return {
    eligibility_status: eligibilityStatus,
    match_category: matchCategory,
    internal_score: capped,
    explanation: reasons.slice(0, 5),
    section,
  }
}

// Entry Point A & B: Run resource-efficient two-stage matching for a user or an opportunity
export async function runMatchingForUser(userId) {
  await assertEcosystemReady()
  await autoCloseExpiredOpportunities()

  await ensureHomeSubscriberSchema().catch(() => {})

  const { rows: uRows } = await query(
    `SELECT u.id, u.country, u.location,
            EXISTS (SELECT 1 FROM user_verified_roles vr WHERE vr.user_id = u.id AND vr.status = 'verified') AS has_verified_role,
            COALESCE(
              (SELECT ARRAY(SELECT sn.niche_title FROM subscriber_niches sn WHERE sn.user_id = u.id AND sn.archived_at IS NULL)),
              ARRAY[]::text[]
            ) AS niches,
            ARRAY[]::text[] AS skills
     FROM users u WHERE u.id = $1`,
    [userId],
  )
  const userProfile = uRows[0]
  if (!userProfile) return { generated: 0 }

  const { rows: pRows } = await query('SELECT * FROM odms_matching_preferences WHERE user_id = $1', [userId])
  const prefs = pRows[0] || null
  if (prefs?.recommendations_paused) return { generated: 0, paused: true }

  const thresholds = await getActiveMatchThresholds()

  // Stage 1: Cheap DB filtering respecting EOMS status & visibility (Part VII §20.4 & §28.2)
  const { rows: opps } = await query(
    `SELECT o.* FROM eoms_opportunities o
     WHERE o.status = 'published'
       AND o.initiator_id != $1
       AND (o.closes_at IS NULL OR o.closes_at > NOW())
       AND (
         o.visibility = 'public'
         OR (o.visibility = 'restricted' AND $1::text = ANY(o.restricted_group_ids))
         OR EXISTS (SELECT 1 FROM eoms_participations p WHERE p.opportunity_id = o.id AND p.user_id = $1)
       )
       AND NOT EXISTS (
         SELECT 1 FROM odms_recommendation_feedback f
         WHERE f.opportunity_id = o.id AND f.user_id = $1
           AND f.action IN ('not_interested', 'not_relevant', 'do_not_recommend_similar')
       )
     ORDER BY COALESCE(o.published_at, o.created_at) DESC
     LIMIT 60`,
    [userId],
  )

  let generated = 0
  for (const opp of opps) {
    const result = evaluateMatch(userProfile, prefs, opp, thresholds)
    await query(
      `INSERT INTO odms_recommendations (
        user_id, opportunity_id, direction, section, eligibility_status,
        match_category, internal_score, explanation, is_sponsored, rule_version, state, updated_at
      ) VALUES ($1,$2,'talent_to_opportunity',$3,$4,$5,$6,$7::jsonb,$8,$9,'generated',NOW())
      ON CONFLICT (user_id, opportunity_id, direction) DO UPDATE SET
        section = EXCLUDED.section,
        eligibility_status = EXCLUDED.eligibility_status,
        match_category = EXCLUDED.match_category,
        internal_score = EXCLUDED.internal_score,
        explanation = EXCLUDED.explanation,
        is_sponsored = EXCLUDED.is_sponsored,
        rule_version = EXCLUDED.rule_version,
        updated_at = NOW()`,
      [
        userId, opp.id, result.section, result.eligibility_status,
        result.match_category, result.internal_score, JSON.stringify(result.explanation),
        Boolean(opp.is_sponsored), thresholds.version || 1,
      ],
    )
    generated++
  }

  // Cost & audit tracking (Part VII §24.6 & §26.4)
  await query(
    `INSERT INTO odms_cost_events (category, units, estimated_cost_kobo, metadata)
     VALUES ('matching_cycle', $1, $2, $3::jsonb)`,
    [generated, Math.round(generated * 0.05 * 100) / 100, JSON.stringify({ trigger: 'user_refresh', user_id: userId })],
  ).catch(() => {})

  await query(
    `INSERT INTO odms_audit_logs (event_type, user_id, rule_version, payload)
     VALUES ('matching_cycle_completed', $1, $2, $3::jsonb)`,
    [userId, thresholds.version || 1, JSON.stringify({ generated })],
  ).catch(() => {})

  return { generated }
}

// Part VII §21 — Central My Matches destination under Explore (5 sections; NO public %)
export async function getMyMatches(userId, filters = {}) {
  await assertEcosystemReady()
  await autoCloseExpiredOpportunities()

  // Trigger lightweight idempotent refresh on open if requested or no active recs exist
  const { rows: countRows } = await query(
    `SELECT COUNT(*)::int AS n FROM odms_recommendations r
     JOIN eoms_opportunities o ON o.id = r.opportunity_id
     WHERE r.user_id = $1 AND o.status = 'published'`,
    [userId],
  )
  if (filters.refresh === '1' || Number(countRows[0]?.n || 0) === 0) {
    await runMatchingForUser(userId)
  }

  const clauses = ['r.user_id = $1', `o.status IN ('published','selection_negotiation','active')`, `r.state != 'dismissed'`]
  const params = [userId]

  if (filters.engagement_type) {
    params.push(filters.engagement_type)
    clauses.push(`o.engagement_type = $${params.length}`)
  }
  if (filters.match_category) {
    params.push(filters.match_category)
    clauses.push(`r.match_category = $${params.length}`)
  }
  if (filters.delivery_mode) {
    params.push(filters.delivery_mode)
    clauses.push(`o.delivery_mode = $${params.length}`)
  }
  if (filters.niche) {
    params.push(`%${String(filters.niche).trim().toLowerCase()}%`)
    clauses.push(`EXISTS (SELECT 1 FROM unnest(o.required_niches) n WHERE LOWER(n) LIKE $${params.length})`)
  }
  if (filters.location) {
    params.push(`%${String(filters.location).trim().toLowerCase()}%`)
    clauses.push(`LOWER(COALESCE(o.location_label,'') || ' ' || COALESCE(o.country,'')) LIKE $${params.length}`)
  }

  // Strictly omit internal_score from public payload (Part VII §20.5: NO public percentages!)
  const { rows: recs } = await query(
    `SELECT r.id AS recommendation_id, r.opportunity_id, r.section, r.eligibility_status,
            r.match_category, r.explanation, r.is_sponsored, r.state, r.created_at, r.updated_at,
            o.title, o.engagement_type, o.workflow_branch, o.description, o.location_label, o.country,
            o.delivery_mode, o.status AS opportunity_status, o.closes_at, o.required_niches,
            o.sponsored_label, o.source_gateway, o.financial_terms,
            u.username AS initiator_username, u.full_name AS initiator_name,
            p.status AS participation_status
     FROM odms_recommendations r
     JOIN eoms_opportunities o ON o.id = r.opportunity_id
     JOIN users u ON u.id = o.initiator_id
     LEFT JOIN eoms_participations p ON p.opportunity_id = o.id AND p.user_id = r.user_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY r.is_sponsored ASC,
       CASE r.match_category WHEN 'excellent' THEN 1 WHEN 'strong' THEN 2 WHEN 'relevant' THEN 3 ELSE 4 END,
       r.updated_at DESC
     LIMIT 80`,
    params,
  )

  // Separate Invitations section (direct from authoritative EOMS participations)
  const { rows: invitations } = await query(
    `SELECT p.id AS participation_id, p.opportunity_id, p.status AS participation_status,
            p.invitation_terms, p.invitation_deadline, p.updated_at,
            o.title, o.engagement_type, o.description, o.delivery_mode, o.location_label, o.status AS opportunity_status,
            u.username AS initiator_username, u.full_name AS initiator_name
     FROM eoms_participations p
     JOIN eoms_opportunities o ON o.id = p.opportunity_id
     JOIN users u ON u.id = o.initiator_id
     WHERE p.user_id = $1 AND p.status = 'invited'
     ORDER BY p.updated_at DESC LIMIT 30`,
    [userId],
  )

  const formatRec = (r) => {
    const host = resolveHostInterface(r.engagement_type, r.source_gateway)
    return {
      ...r,
      match_category_label: MATCH_CATEGORY_LABELS[r.match_category] || 'Relevant Match',
      ...host,
    }
  }

  // Mark returned generated recs as delivered for funnel tracking
  const deliveredIds = recs.filter((r) => r.state === 'generated').map((r) => r.recommendation_id)
  if (deliveredIds.length) {
    await query(
      `UPDATE odms_recommendations SET state='delivered', delivered_at=NOW() WHERE id = ANY($1::uuid[])`,
      [deliveredIds],
    ).catch(() => {})
  }

  return {
    sections: {
      best_matches: recs.filter((r) => r.section === 'best_matches').map(formatRec),
      new_matches: recs.filter((r) => r.section === 'new_matches').map(formatRec),
      adjacent_opportunities: recs.filter((r) => r.section === 'adjacent_opportunities').map(formatRec),
      discovery: recs.filter((r) => r.section === 'discovery').map(formatRec),
      invitations,
    },
    counts: {
      best_matches: recs.filter((r) => r.section === 'best_matches').length,
      new_matches: recs.filter((r) => r.section === 'new_matches').length,
      adjacent_opportunities: recs.filter((r) => r.section === 'adjacent_opportunities').length,
      discovery: recs.filter((r) => r.section === 'discovery').length,
      invitations: invitations.length,
    },
  }
}

// Contextual recommendations inside Showroom, Bentofield, and Hits & Vibes (Part VII §21.3)
export async function getContextualRecommendations(userId, surface) {
  if (!userId || !UUID.test(String(userId))) return { items: [] }
  const ready = (await query("SELECT to_regclass('odms_recommendations') AS tbl")).rows[0]?.tbl
  if (!ready) return { items: [] }

  const typesBySurface = {
    showroom: ['collaboration', 'audition_tryout', 'post_challenge', 'exhibition_showcase'],
    bentofield: ['paid_booking', 'hire', 'sponsorship', 'investment_partnership'],
    vibes: ['mentor_coaching', 'workshop_masterclass', 'post_challenge', 'collaboration'],
  }
  const allowedTypes = typesBySurface[surface] || typesBySurface.showroom

  const { rows } = await query(
    `SELECT r.id AS recommendation_id, r.opportunity_id, r.match_category, r.eligibility_status, r.explanation, r.is_sponsored,
            o.title, o.engagement_type, o.location_label, o.delivery_mode, o.closes_at, o.sponsored_label
     FROM odms_recommendations r
     JOIN eoms_opportunities o ON o.id = r.opportunity_id
     WHERE r.user_id = $1
       AND o.status = 'published'
       AND o.engagement_type = ANY($2::text[])
       AND r.state != 'dismissed'
     ORDER BY CASE r.match_category WHEN 'excellent' THEN 1 WHEN 'strong' THEN 2 WHEN 'relevant' THEN 3 ELSE 4 END,
              r.updated_at DESC
     LIMIT 6`,
    [userId, allowedTypes],
  )
  return {
    surface,
    items: rows.map((r) => ({
      ...r,
      match_category_label: MATCH_CATEGORY_LABELS[r.match_category] || 'Relevant Match',
    })),
  }
}

// 3-Level Matching Preferences (Part VII §22)
export async function getMatchingPreferences(userId) {
  await assertEcosystemReady()
  const { rows } = await query('SELECT * FROM odms_matching_preferences WHERE user_id = $1', [userId])
  return {
    preferences: rows[0] || {
      user_id: userId,
      essential_requirements: {},
      preferred_conditions: {},
      open_to_opportunities: {},
      preferred_niches: [],
      preferred_skills: [],
      preferred_engagement_types: [],
      geographic_scope: 'national',
      preferred_location: '',
      delivery_modes: ['physical', 'virtual', 'hybrid'],
      availability_status: 'available',
      is_private: true,
      recommendations_paused: false,
      notification_frequency: 'daily_digest',
      type_frequencies: {},
    },
  }
}

export async function saveMatchingPreferences(userId, body) {
  await assertEcosystemReady()
  const freq = ['immediate', 'daily_digest', 'weekly_digest', 'off'].includes(body?.notification_frequency)
    ? body.notification_frequency : 'daily_digest'
  const { rows } = await query(
    `INSERT INTO odms_matching_preferences (
      user_id, essential_requirements, preferred_conditions, open_to_opportunities,
      preferred_niches, preferred_skills, preferred_engagement_types,
      geographic_scope, preferred_location, delivery_modes, availability_status,
      financial_min_kobo, financial_max_kobo, is_private, recommendations_paused,
      notification_frequency, type_frequencies, updated_at
    ) VALUES ($1,$2::jsonb,$3::jsonb,$4::jsonb,$5::text[],$6::text[],$7::text[],$8,$9,$10::text[],$11,$12,$13,$14,$15,$16,$17::jsonb,NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      essential_requirements = EXCLUDED.essential_requirements,
      preferred_conditions = EXCLUDED.preferred_conditions,
      open_to_opportunities = EXCLUDED.open_to_opportunities,
      preferred_niches = EXCLUDED.preferred_niches,
      preferred_skills = EXCLUDED.preferred_skills,
      preferred_engagement_types = EXCLUDED.preferred_engagement_types,
      geographic_scope = EXCLUDED.geographic_scope,
      preferred_location = EXCLUDED.preferred_location,
      delivery_modes = EXCLUDED.delivery_modes,
      availability_status = EXCLUDED.availability_status,
      financial_min_kobo = EXCLUDED.financial_min_kobo,
      financial_max_kobo = EXCLUDED.financial_max_kobo,
      is_private = EXCLUDED.is_private,
      recommendations_paused = EXCLUDED.recommendations_paused,
      notification_frequency = EXCLUDED.notification_frequency,
      type_frequencies = EXCLUDED.type_frequencies,
      updated_at = NOW()
    RETURNING *`,
    [
      userId,
      JSON.stringify(body?.essential_requirements || {}),
      JSON.stringify(body?.preferred_conditions || {}),
      JSON.stringify(body?.open_to_opportunities || {}),
      cleanArray(body?.preferred_niches),
      cleanArray(body?.preferred_skills),
      cleanArray(body?.preferred_engagement_types),
      cleanText(body?.geographic_scope, 40) || 'national',
      cleanText(body?.preferred_location, 120) || null,
      cleanArray(body?.delivery_modes).length ? cleanArray(body.delivery_modes) : ['physical', 'virtual', 'hybrid'],
      cleanText(body?.availability_status, 40) || 'available',
      body?.financial_min_kobo != null ? Number(body.financial_min_kobo) : null,
      body?.financial_max_kobo != null ? Number(body.financial_max_kobo) : null,
      body?.is_private !== false,
      body?.recommendations_paused === true,
      freq,
      JSON.stringify(body?.type_frequencies || {}),
    ],
  )
  // Entry Point B: re-evaluate matches when preferences update
  await runMatchingForUser(userId).catch(() => {})
  return { ok: true, preferences: rows[0] }
}

// 6 Feedback actions + inaccurate/unfair complaint logging (Part VII §22.3 & §26.5)
export async function recordMatchFeedback(userId, body) {
  await assertEcosystemReady()
  const oppId = body?.opportunity_id
  const action = String(body?.action || '').trim()
  if (!UUID.test(String(oppId || ''))) throw bad(400, 'Invalid opportunity ID.')
  if (!MATCH_FEEDBACK_KEYS.has(action) && action !== 'complaint_inaccurate') {
    throw bad(400, 'Unsupported feedback action.')
  }
  const recId = UUID.test(String(body?.recommendation_id || '')) ? body.recommendation_id : null
  const note = cleanText(body?.note, 600) || null
  const { rows } = await query(
    `INSERT INTO odms_recommendation_feedback (recommendation_id, opportunity_id, user_id, action, note)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [recId, oppId, userId, action, note],
  )

  if (recId) {
    if (['not_interested', 'not_relevant', 'do_not_recommend_similar'].includes(action)) {
      await query(`UPDATE odms_recommendations SET state='dismissed', updated_at=NOW() WHERE id=$1 AND user_id=$2`, [recId, userId])
    } else if (action === 'interested' || action === 'save_for_later') {
      await query(`UPDATE odms_recommendations SET state='interacted', updated_at=NOW() WHERE id=$1 AND user_id=$2`, [recId, userId])
    }
  }
  if (action === 'complaint_inaccurate') {
    await query(
      `INSERT INTO governance_cases (case_type, target_user_id, target_ref_id, summary, investigator_id, status)
       VALUES ('matching_complaint', $1, $2, $3, $1, 'open')`,
      [userId, oppId, note || 'User reported inaccurate or unfair recommendation'],
    ).catch(() => {})
  }
  await query(
    `INSERT INTO odms_audit_logs (event_type, opportunity_id, user_id, actor_id, payload)
     VALUES ('recommendation_feedback', $1, $2, $2, $3::jsonb)`,
    [oppId, userId, JSON.stringify({ action, note })],
  ).catch(() => {})
  return { ok: true, feedback: rows[0] }
}

// Unified Notification Settings (quiet hours, time zones, channels, 5 categories, offsets)
export async function getNotificationSettings(userId) {
  await assertEcosystemReady()
  const { rows } = await query('SELECT * FROM user_notification_settings WHERE user_id = $1', [userId])
  return {
    settings: rows[0] || {
      user_id: userId,
      time_zone: 'Africa/Lagos',
      quiet_hours_enabled: true,
      quiet_hours_start: RESERVED_DECISION_DEFAULTS.quietHoursDefaultStart,
      quiet_hours_end: RESERVED_DECISION_DEFAULTS.quietHoursDefaultEnd,
      channel_in_app: true,
      channel_push: true,
      channel_email: true,
      channel_sms_critical_only: false,
      categories: Object.fromEntries(ODMS_NOTIFICATION_CATEGORIES.map((c) => [c.key, c.key === 'new_matches' ? 'daily_digest' : 'immediate'])),
      deadline_offsets: DEADLINE_REMINDER_OFFSETS.map((o) => o.key),
      type_frequencies: {},
    },
  }
}

export async function saveNotificationSettings(userId, body) {
  await assertEcosystemReady()
  const { rows } = await query(
    `INSERT INTO user_notification_settings (
      user_id, time_zone, quiet_hours_enabled, quiet_hours_start, quiet_hours_end,
      channel_in_app, channel_push, channel_email, channel_sms_critical_only,
      categories, deadline_offsets, type_frequencies, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::text[],$12::jsonb,NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      time_zone = EXCLUDED.time_zone,
      quiet_hours_enabled = EXCLUDED.quiet_hours_enabled,
      quiet_hours_start = EXCLUDED.quiet_hours_start,
      quiet_hours_end = EXCLUDED.quiet_hours_end,
      channel_in_app = EXCLUDED.channel_in_app,
      channel_push = EXCLUDED.channel_push,
      channel_email = EXCLUDED.channel_email,
      channel_sms_critical_only = EXCLUDED.channel_sms_critical_only,
      categories = EXCLUDED.categories,
      deadline_offsets = EXCLUDED.deadline_offsets,
      type_frequencies = EXCLUDED.type_frequencies,
      updated_at = NOW()
    RETURNING *`,
    [
      userId,
      cleanText(body?.time_zone, 64) || 'Africa/Lagos',
      body?.quiet_hours_enabled !== false,
      cleanText(body?.quiet_hours_start, 8) || '22:00',
      cleanText(body?.quiet_hours_end, 8) || '07:00',
      body?.channel_in_app !== false,
      body?.channel_push !== false,
      body?.channel_email !== false,
      body?.channel_sms_critical_only === true,
      JSON.stringify(body?.categories || {}),
      cleanArray(body?.deadline_offsets, 4).filter((o) => ['7d', '3d', '24h', 'final'].includes(o)),
      JSON.stringify(body?.type_frequencies || {}),
    ],
  )
  return { ok: true, settings: rows[0] }
}

// Configurable deadline reminders stopped automatically once user acts (Part VII §25.5 & §25.6)
export async function dispatchDeadlineReminders() {
  await assertEcosystemReady()
  let sent = 0
  for (const offset of DEADLINE_REMINDER_OFFSETS) {
    const { rows } = await query(
      `SELECT p.opportunity_id, p.user_id, o.title, o.closes_at
       FROM eoms_participations p
       JOIN eoms_opportunities o ON o.id = p.opportunity_id
       WHERE o.status = 'published'
         AND o.closes_at IS NOT NULL
         AND p.status IN ('saved', 'interested')
         AND o.closes_at > NOW()
         AND o.closes_at <= NOW() + ($1 || ' hours')::interval
         AND NOT EXISTS (
           SELECT 1 FROM notification_deadline_reminders d
           WHERE d.opportunity_id = p.opportunity_id AND d.user_id = p.user_id AND d.offset_key = $2
         )
       LIMIT 50`,
      [String(offset.hours), offset.key],
    )
    for (const r of rows) {
      await query(
        `INSERT INTO notification_deadline_reminders (opportunity_id, user_id, offset_key, channel)
         VALUES ($1,$2,$3,'in_app') ON CONFLICT DO NOTHING`,
        [r.opportunity_id, r.user_id, offset.key],
      )
      await notifyUser({
        userId: r.user_id,
        type: 'employment_deadline_alert',
        title: `Deadline reminder: ${r.title}`,
        body: `Closes in under ${offset.label.toLowerCase()}.`,
        linkUrl: `/opportunities?id=${r.opportunity_id}`,
        metadata: { opportunity_id: r.opportunity_id, offset: offset.key },
      }).catch(() => {})
      sent++
    }
  }
  return { sent }
}
