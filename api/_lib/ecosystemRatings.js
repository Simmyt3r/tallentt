// Stage 3: 11-Type Weighted Engagement Rating Engine with Reciprocal Blind Confidentiality,
// Configurable 14-Day Window & Minimum Sample Thresholds, Anomaly Detection, Appeals,
// Niche Card Projection & Orbit Score Quality Boundary.
import { query, getClient } from './db.js'
import { assertEcosystemReady, isUserAdmin } from './ecosystemEoms.js'
import {
  DEFAULT_RATING_THRESHOLDS,
  RATING_CRITERIA,
  classifyRatingDisplay,
  computeWeightedRating,
} from '../../shared/ecosystem.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const cleanText = (v, max = 1200) => String(v || '').trim().slice(0, max)

export async function getActiveRatingThresholds(db = { query }) {
  try {
    const { rows } = await db.query(
      `SELECT version_number, config_json FROM ecosystem_config_versions
       WHERE config_domain = 'rating_thresholds' AND status = 'active'
       ORDER BY version_number DESC LIMIT 1`,
    )
    if (rows[0]?.config_json) {
      return {
        version: rows[0].version_number,
        ...DEFAULT_RATING_THRESHOLDS,
        ...rows[0].config_json,
      }
    }
  } catch {
    // Fall back to configurable default
  }
  return { version: 1, ...DEFAULT_RATING_THRESHOLDS }
}

// Reveal blind reciprocal ratings once BOTH parties submit OR the rating window closes (Part IV §13.4)
export async function revealEligibleReciprocalRatings(db = { query }, engagementRecordId = null) {
  const filter = engagementRecordId && UUID.test(String(engagementRecordId))
    ? 'AND r.engagement_record_id = $1'
    : ''
  const params = filter ? [engagementRecordId] : []
  const { rows } = await db.query(
    `UPDATE engagement_ratings r
     SET is_revealed = TRUE, revealed_at = NOW()
     WHERE r.is_revealed = FALSE
       ${filter}
       AND (
         r.window_closes_at <= NOW()
         OR EXISTS (
           SELECT 1 FROM engagement_ratings peer
           WHERE peer.engagement_record_id = r.engagement_record_id
             AND peer.rater_id = r.subject_id
             AND peer.subject_id = r.rater_id
         )
       )
     RETURNING id`,
    params,
  )
  return rows.length
}

export async function submitEngagementRating(userId, body) {
  await assertEcosystemReady()
  const recordId = body?.engagement_record_id
  const roleDirection = String(body?.role_direction || '').trim()
  if (!UUID.test(String(recordId || ''))) throw bad(400, 'Select a valid engagement record to rate.')

  const thresholds = await getActiveRatingThresholds()
  const client = await getClient()
  let inserted
  let revealedCount = 0

  try {
    await client.query('BEGIN')
    const { rows: recRows } = await client.query(
      `SELECT r.*, o.title AS opp_title
       FROM eoms_engagement_records r
       JOIN eoms_opportunities o ON o.id = r.opportunity_id
       WHERE r.id = $1 FOR UPDATE OF r`,
      [recordId],
    )
    const rec = recRows[0]
    if (!rec) throw bad(404, 'Engagement record not found.')
    if (!['completed', 'partial'].includes(rec.outcome_status)) {
      throw bad(409, 'Ratings are only available after an eligible completion or evaluation stage.')
    }

    // Verified participants only (Part IV §13.2)
    const isInitiator = rec.initiator_id === userId
    const isParticipant = rec.participant_id === userId
    if (!isInitiator && !isParticipant) {
      throw bad(403, 'Only verified participants in this engagement may submit a rating.')
    }
    const subjectId = isInitiator ? rec.participant_id : rec.initiator_id
    if (!subjectId || subjectId === userId) {
      throw bad(409, 'Reciprocal subject is missing for this engagement record.')
    }

    const windowClose = rec.rating_window_closes_at
      ? new Date(rec.rating_window_closes_at)
      : new Date(new Date(rec.completed_at || rec.created_at).getTime() + thresholds.ratingWindowDays * 86400000)
    if (windowClose <= new Date()) {
      throw bad(409, 'The rating window for this engagement has closed.')
    }

    // Validate engagement-specific weighted criteria (Part IV §14)
    const { overall, normalizedScores } = computeWeightedRating(rec.engagement_type, roleDirection, body?.criteria_scores)
    const comment = cleanText(body?.comment, 1200)

    // Anti-retaliation / manipulation anomaly check (Part IV §13.7)
    const anomalyFlags = []
    const { rows: burst } = await client.query(
      `SELECT COUNT(*)::int AS n FROM engagement_ratings
       WHERE rater_id = $1 AND subject_id = $2 AND created_at >= NOW() - INTERVAL '24 hours'`,
      [userId, subjectId],
    )
    if (Number(burst[0]?.n || 0) >= 3) anomalyFlags.push('high_frequency_pair')
    if (overall <= 1.2 && comment.length < 10) anomalyFlags.push('low_score_minimal_context')

    const { rows } = await client.query(
      `INSERT INTO engagement_ratings (
        engagement_record_id, opportunity_id, engagement_type, role_direction,
        rater_id, subject_id, criteria_version, criteria_scores, overall_score,
        comment, window_closes_at, is_revealed, anomaly_flags, moderation_status
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,FALSE,$12::jsonb,$13)
      RETURNING *`,
      [
        rec.id, rec.opportunity_id, rec.engagement_type, roleDirection,
        userId, subjectId, thresholds.version || 1,
        JSON.stringify(normalizedScores), overall, comment, windowClose.toISOString(),
        JSON.stringify(anomalyFlags),
        anomalyFlags.includes('high_frequency_pair') ? 'flagged' : 'active',
      ],
    )
    inserted = rows[0]

    // Reveal if BOTH parties have now rated
    revealedCount = await revealEligibleReciprocalRatings(client, rec.id)
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err.code === '23505') throw bad(409, 'You have already submitted this rating for the engagement.')
    throw err
  } finally {
    client.release()
  }

  return {
    ok: true,
    rating: inserted,
    confidentiality: revealedCount > 0
      ? 'Both parties have rated — reciprocal ratings are now revealed.'
      : 'Your rating is saved confidentially and remains hidden until the other party submits or the rating window closes.',
  }
}

// Per-engagement-type Niche Card rating summaries (NO misleading universal average across 11 types!)
export async function getUserRatingSummary(subjectId, viewerId = null) {
  try {
    const ready = (await query("SELECT to_regclass('engagement_ratings') AS tbl")).rows[0]?.tbl
    if (!ready) return { by_type: [], pending_to_rate: [], thresholds: DEFAULT_RATING_THRESHOLDS }
  } catch {
    return { by_type: [], pending_to_rate: [], thresholds: DEFAULT_RATING_THRESHOLDS }
  }

  await revealEligibleReciprocalRatings()
  const thresholds = await getActiveRatingThresholds()

  const { rows: grouped } = await query(
    `SELECT engagement_type,
            COUNT(*)::int AS rating_count,
            AVG(overall_score)::float AS avg_score
     FROM engagement_ratings
     WHERE subject_id = $1
       AND is_revealed = TRUE
       AND moderation_status = 'active'
     GROUP BY engagement_type
     ORDER BY rating_count DESC`,
    [subjectId],
  )

  const byType = grouped.map((g) => ({
    engagement_type: g.engagement_type,
    ...classifyRatingDisplay(g.rating_count, g.avg_score, thresholds),
  }))

  // Dimension breakdowns per type
  const { rows: rawRatings } = await query(
    `SELECT id, engagement_type, role_direction, criteria_scores, overall_score, comment, revealed_at, created_at
     FROM engagement_ratings
     WHERE subject_id = $1 AND is_revealed = TRUE AND moderation_status = 'active'
     ORDER BY revealed_at DESC NULLS LAST, created_at DESC LIMIT 60`,
    [subjectId],
  )

  const dimensionsByType = {}
  for (const r of rawRatings) {
    const scores = r.criteria_scores || {}
    if (!dimensionsByType[r.engagement_type]) dimensionsByType[r.engagement_type] = {}
    for (const [k, v] of Object.entries(scores)) {
      if (!dimensionsByType[r.engagement_type][k]) dimensionsByType[r.engagement_type][k] = { sum: 0, count: 0 }
      dimensionsByType[r.engagement_type][k].sum += Number(v || 0)
      dimensionsByType[r.engagement_type][k].count += 1
    }
  }

  const enriched = byType.map((entry) => ({
    ...entry,
    criteria_breakdown: Object.entries(dimensionsByType[entry.engagement_type] || {}).map(([key, agg]) => ({
      key,
      average: Math.round((agg.sum / agg.count) * 100) / 100,
    })),
  }))

  // Only show viewer's pending rateable records when viewing own dashboard
  let pendingToRate = []
  if (viewerId && viewerId === subjectId) {
    const { rows: pRows } = await query(
      `SELECT r.id AS engagement_record_id, r.opportunity_id, r.engagement_type, r.workflow_branch,
              r.initiator_id, r.participant_id, r.rating_window_closes_at, o.title AS opp_title
       FROM eoms_engagement_records r
       JOIN eoms_opportunities o ON o.id = r.opportunity_id
       WHERE r.outcome_status IN ('completed', 'partial')
         AND (r.initiator_id = $1 OR r.participant_id = $1)
         AND (r.rating_window_closes_at IS NULL OR r.rating_window_closes_at > NOW())
         AND NOT EXISTS (
           SELECT 1 FROM engagement_ratings er
           WHERE er.engagement_record_id = r.id AND er.rater_id = $1
         )
       ORDER BY r.completed_at DESC NULLS LAST LIMIT 20`,
      [viewerId],
    )
    pendingToRate = pRows.map((p) => {
      const roleOptions = Object.entries(RATING_CRITERIA[p.engagement_type] || {}).map(([key, val]) => ({
        key,
        label: val.label,
        criteria: val.criteria,
      }))
      return { ...p, role_options: roleOptions }
    })
  }

  return {
    thresholds,
    by_type: enriched,
    recent_revealed: rawRatings.slice(0, 15),
    pending_to_rate: pendingToRate,
  }
}

// Quality modifier strictly inside existing Orbit Score allocations (Part IV §16)
// Never adds new weight, never alters publishing privileges.
export async function getOrbitQualityModifier(userId) {
  try {
    const ready = (await query("SELECT to_regclass('engagement_ratings') AS tbl")).rows[0]?.tbl
    if (!ready) return { factor: 1.0, revealed_count: 0 }
    const { rows } = await query(
      `SELECT COUNT(*)::int AS n, AVG(overall_score)::float AS avg_score
       FROM engagement_ratings
       WHERE subject_id = $1 AND is_revealed = TRUE AND moderation_status = 'active'`,
      [userId],
    )
    const n = Number(rows[0]?.n || 0)
    if (n < 3) return { factor: 1.0, revealed_count: n }
    // Gentle quality modulation (0.90x to 1.00x max) — never creates bonus multiplier
    const avg = Number(rows[0]?.avg_score || 5)
    const factor = Math.max(0.9, Math.min(1.0, 0.9 + ((avg - 1) / 4) * 0.1))
    return { factor: Math.round(factor * 1000) / 1000, revealed_count: n }
  } catch {
    return { factor: 1.0, revealed_count: 0 }
  }
}

export async function submitRatingAppeal(userId, body) {
  await assertEcosystemReady()
  const ratingId = body?.rating_id
  const reason = cleanText(body?.reason, 1200)
  if (!UUID.test(String(ratingId || '')) || reason.length < 10) {
    throw bad(400, 'Select a rating and state your appeal reason (min 10 characters).')
  }
  const { rows: rRows } = await query('SELECT * FROM engagement_ratings WHERE id = $1', [ratingId])
  if (!rRows[0]) throw bad(404, 'Rating not found.')
  if (rRows[0].subject_id !== userId && rRows[0].rater_id !== userId) {
    throw bad(403, 'Only a party to this rating can submit an appeal.')
  }
  const { rows } = await query(
    `INSERT INTO engagement_rating_appeals (rating_id, appellant_id, reason)
     VALUES ($1,$2,$3) RETURNING *`,
    [ratingId, userId, reason],
  )
  return { ok: true, appeal: rows[0] }
}

export async function adminResolveRatingAppeal(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const appealId = body?.appeal_id
  const status = ['upheld', 'modified', 'removed'].includes(body?.status) ? body.status : null
  const written = cleanText(body?.written_decision, 1200)
  if (!UUID.test(String(appealId || '')) || !status || written.length < 10) {
    throw bad(400, 'Provide appeal ID, decision (upheld/modified/removed), and written reasons.')
  }
  const { rows } = await query(
    `UPDATE engagement_rating_appeals
     SET status=$2, reviewer_id=$3, written_decision=$4, resolved_at=NOW()
     WHERE id=$1 RETURNING *`,
    [appealId, status, adminId, written],
  )
  if (!rows[0]) throw bad(404, 'Appeal not found.')
  if (status === 'removed') {
    await query(
      `UPDATE engagement_ratings SET moderation_status='hidden_moderation', moderation_reason=$2, moderated_by=$3 WHERE id=$1`,
      [rows[0].rating_id, written, adminId],
    )
  }
  await query(
    `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES ($1,'rating_appeal_resolved','engagement_rating_appeal',$2,$3::jsonb)`,
    [adminId, appealId, JSON.stringify({ status, written_decision: written })],
  )
  return { ok: true, appeal: rows[0] }
}
