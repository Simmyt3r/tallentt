// Path: api/_lib/liveModeration.js
// Admin-reviewed Live reports, progressive warning escalation, Inquire/Live restrictions,
// and 48-hour SLA appeals.
import { query, getClient } from './db.js'
import { notifyUser } from './notifications.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const LIVE_REPORT_REASONS = Object.freeze([
  'harassment',
  'spam',
  'unsafe_content',
  'scam',
  'impersonation',
  'other',
])
const REASON_SET = new Set(LIVE_REPORT_REASONS)
export const APPEAL_SLA_HOURS = 48

function fail(status, message) {
  return Object.assign(new Error(message), { status })
}

function requireUuid(value, label = 'id') {
  const clean = String(value || '').trim()
  if (!UUID_RE.test(clean)) throw fail(400, `A valid ${label} is required.`)
  return clean
}

export async function moderationSchemaInstalled(db = { query }) {
  const { rows } = await db.query(`
    SELECT
      to_regclass('live_reports') IS NOT NULL AS reports,
      to_regclass('live_moderation_actions') IS NOT NULL AS actions,
      to_regclass('live_moderation_appeals') IS NOT NULL AS appeals
  `)
  return Boolean(rows[0]?.reports && rows[0]?.actions && rows[0]?.appeals)
}

async function requireSchema(db = { query }) {
  if (!(await moderationSchemaInstalled(db))) {
    throw fail(503, 'Apply the Live moderation migration in Admin first.')
  }
}

export function escalationPolicyForStrike(strikeCountBefore) {
  const nextStrike = Math.min(3, Math.max(1, Number(strikeCountBefore || 0) + 1))
  if (nextStrike === 1) {
    return {
      strike_level: 1,
      action_type: 'warning',
      restriction_scope: 'none',
      restriction_hours: 0,
      label: 'First warning',
    }
  }
  if (nextStrike === 2) {
    return {
      strike_level: 2,
      action_type: 'inquire_24h',
      restriction_scope: 'inquire',
      restriction_hours: 24,
      label: 'Second warning (24-hour Inquire restriction)',
    }
  }
  return {
    strike_level: 3,
    action_type: 'live_7d',
    restriction_scope: 'live',
    restriction_hours: 24 * 7,
    label: 'Third confirmed pattern (7-day Live restriction)',
  }
}

async function expireElapsedRestrictions(db, userId) {
  await db.query(
    `UPDATE live_moderation_actions
     SET status = 'expired'
     WHERE user_id = $1
       AND status = 'active'
       AND restriction_until IS NOT NULL
       AND restriction_until <= NOW()`,
    [userId],
  )
}

export async function assertInquireAllowed(userId, db = { query }) {
  if (!userId || !(await moderationSchemaInstalled(db))) return
  await expireElapsedRestrictions(db, userId)
  const { rows } = await db.query(
    `SELECT restriction_until
     FROM live_moderation_actions
     WHERE user_id = $1
       AND status = 'active'
       AND restriction_scope = 'inquire'
       AND restriction_until > NOW()
     ORDER BY restriction_until DESC
     LIMIT 1`,
    [userId],
  )
  if (rows[0]) {
    const untilLabel = new Date(rows[0].restriction_until).toLocaleString('en-NG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
    throw fail(403, `Your account has a 24-hour Inquire restriction until ${untilLabel}. You may appeal in Live moderation status.`)
  }
}

export async function assertLiveBroadcastAllowed(userId, db = { query }) {
  if (!userId || !(await moderationSchemaInstalled(db))) return
  await expireElapsedRestrictions(db, userId)
  const { rows } = await db.query(
    `SELECT restriction_until
     FROM live_moderation_actions
     WHERE user_id = $1
       AND status = 'active'
       AND restriction_scope = 'live'
       AND restriction_until > NOW()
     ORDER BY restriction_until DESC
     LIMIT 1`,
    [userId],
  )
  if (rows[0]) {
    const untilLabel = new Date(rows[0].restriction_until).toLocaleString('en-NG', {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
    throw fail(403, `Your account has a 7-day Live restriction until ${untilLabel}. Submit an appeal for Admin review within 48 hours.`)
  }
}

export async function submitLiveReport(userId, body = {}) {
  await requireSchema()
  const streamId = requireUuid(body.stream_id, 'stream_id')
  const reason = String(body.reason || '').trim().toLowerCase()
  if (!REASON_SET.has(reason)) {
    throw fail(400, 'Choose a valid report reason.')
  }
  const details = String(body.details || '').replace(/\s+/g, ' ').trim().slice(0, 1000)

  const client = await getClient()
  let report
  try {
    await client.query('BEGIN')
    const { rows: streams } = await client.query(
      `SELECT id, talent_id, title FROM live_streams WHERE id = $1 FOR SHARE`,
      [streamId],
    )
    const stream = streams[0]
    if (!stream) throw fail(404, 'Live stream not found.')
    const reportedUserId = body.reported_user_id
      ? requireUuid(body.reported_user_id, 'reported_user_id')
      : stream.talent_id
    if (reportedUserId === userId) {
      throw fail(403, 'You cannot report yourself.')
    }
    if (reportedUserId !== stream.talent_id) {
      const { rows: target } = await client.query('SELECT id FROM users WHERE id = $1', [reportedUserId])
      if (!target[0]) throw fail(404, 'Reported user not found.')
    }

    const { rows: existing } = await client.query(
      `SELECT id, status FROM live_reports WHERE stream_id = $1 AND reporter_id = $2`,
      [streamId, userId],
    )
    if (existing[0]) {
      await client.query('COMMIT')
      return { ok: true, already_reported: true, report: existing[0] }
    }

    const { rows: quota } = await client.query(
      `SELECT COUNT(*)::int AS count FROM live_reports
       WHERE reporter_id = $1 AND created_at > NOW() - INTERVAL '24 hours'`,
      [userId],
    )
    if (Number(quota[0]?.count || 0) >= 20) {
      throw fail(429, 'Daily Live report limit reached. Try again tomorrow.')
    }

    const { rows: inserted } = await client.query(
      `INSERT INTO live_reports (stream_id, reported_user_id, reporter_id, reason, details)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, stream_id, reported_user_id, reason, details, status, created_at`,
      [streamId, reportedUserId, userId, reason, details],
    )
    report = inserted[0]
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  return { ok: true, already_reported: false, report }
}

export async function getMyModerationState(userId) {
  if (!(await moderationSchemaInstalled())) {
    return {
      installed: false,
      active_strikes: 0,
      inquire_restricted_until: null,
      live_restricted_until: null,
      actions: [],
      appeals: [],
    }
  }
  await expireElapsedRestrictions({ query }, userId)
  const [{ rows: actions }, { rows: appeals }] = await Promise.all([
    query(
      `SELECT a.id, a.report_id, a.strike_level, a.action_type, a.restriction_scope,
              a.restriction_until, a.status, a.reason, a.created_at, a.lifted_at,
              ap.id AS appeal_id, ap.status AS appeal_status, ap.due_at AS appeal_due_at,
              ap.resolution_note AS appeal_resolution_note, ap.reviewed_at AS appeal_reviewed_at
       FROM live_moderation_actions a
       LEFT JOIN live_moderation_appeals ap
         ON ap.moderation_action_id = a.id AND ap.user_id = a.user_id
       WHERE a.user_id = $1
       ORDER BY a.created_at DESC
       LIMIT 30`,
      [userId],
    ),
    query(
      `SELECT ap.id, ap.moderation_action_id, ap.explanation, ap.status, ap.created_at,
              ap.due_at, ap.reviewed_at, ap.resolution_note
       FROM live_moderation_appeals ap
       WHERE ap.user_id = $1
       ORDER BY ap.created_at DESC
       LIMIT 30`,
      [userId],
    ),
  ])

  const now = Date.now()
  const activeInquire = actions.find(
    (a) => a.status === 'active' && a.restriction_scope === 'inquire' && a.restriction_until && new Date(a.restriction_until).getTime() > now,
  )
  const activeLive = actions.find(
    (a) => a.status === 'active' && a.restriction_scope === 'live' && a.restriction_until && new Date(a.restriction_until).getTime() > now,
  )
  const activeStrikes = actions.filter((a) => a.status !== 'overturned').length

  return {
    installed: true,
    active_strikes: activeStrikes,
    inquire_restricted_until: activeInquire?.restriction_until || null,
    live_restricted_until: activeLive?.restriction_until || null,
    actions,
    appeals,
  }
}

export async function submitModerationAppeal(userId, body = {}) {
  await requireSchema()
  const actionId = requireUuid(body.moderation_action_id, 'moderation_action_id')
  const explanation = String(body.explanation || '').trim()
  if (explanation.length < 15 || explanation.length > 1000) {
    throw fail(400, 'Explain your appeal in 15 to 1,000 characters.')
  }

  const client = await getClient()
  let appeal
  try {
    await client.query('BEGIN')
    const { rows: actionRows } = await client.query(
      `SELECT * FROM live_moderation_actions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
      [actionId, userId],
    )
    const action = actionRows[0]
    if (!action) throw fail(404, 'Moderation record not found.')
    if (action.status === 'overturned') {
      throw fail(409, 'This moderation action has already been overturned.')
    }

    const { rows: existing } = await client.query(
      `SELECT id, status FROM live_moderation_appeals WHERE moderation_action_id = $1 AND user_id = $2`,
      [actionId, userId],
    )
    if (existing[0]) {
      throw fail(409, `An appeal for this moderation action is already ${existing[0].status}.`)
    }

    const { rows: inserted } = await client.query(
      `INSERT INTO live_moderation_appeals (moderation_action_id, user_id, explanation, due_at)
       VALUES ($1, $2, $3, NOW() + INTERVAL '48 hours')
       RETURNING id, moderation_action_id, user_id, explanation, status, created_at, due_at`,
      [actionId, userId, explanation],
    )
    appeal = inserted[0]
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  return { ok: true, appeal }
}

export async function adminLiveModerationQueue() {
  if (!(await moderationSchemaInstalled())) {
    return {
      installed: false,
      reports: [],
      appeals: [],
      counts: { pending_reports: 0, pending_appeals: 0, overdue_appeals: 0 },
    }
  }

  const [{ rows: reports }, { rows: appeals }] = await Promise.all([
    query(
      `SELECT r.id, r.stream_id, r.reported_user_id, r.reporter_id, r.reason, r.details,
              r.status, r.created_at,
              ls.title AS stream_title, ls.status AS stream_status, ls.category AS stream_category,
              ru.username AS reported_username, ru.full_name AS reported_full_name,
              rep.username AS reporter_username,
              (SELECT COUNT(*)::int FROM live_moderation_actions a
               WHERE a.user_id = r.reported_user_id AND a.status <> 'overturned') AS current_strikes
       FROM live_reports r
       JOIN live_streams ls ON ls.id = r.stream_id
       JOIN users ru ON ru.id = r.reported_user_id
       JOIN users rep ON rep.id = r.reporter_id
       WHERE r.status = 'pending'
       ORDER BY r.created_at ASC
       LIMIT 50`,
    ),
    query(
      `SELECT ap.id, ap.moderation_action_id, ap.user_id, ap.explanation, ap.status,
              ap.created_at, ap.due_at,
              GREATEST(0, EXTRACT(EPOCH FROM (ap.due_at - NOW())) / 3600.0)::float AS hours_remaining,
              (NOW() > ap.due_at) AS is_overdue,
              a.strike_level, a.action_type, a.restriction_scope, a.restriction_until,
              a.status AS action_status, a.reason AS action_reason,
              u.username, u.full_name
       FROM live_moderation_appeals ap
       JOIN live_moderation_actions a ON a.id = ap.moderation_action_id
       JOIN users u ON u.id = ap.user_id
       WHERE ap.status = 'pending'
       ORDER BY ap.due_at ASC, ap.created_at ASC
       LIMIT 50`,
    ),
  ])

  const enrichedReports = reports.map((row) => ({
    ...row,
    next_escalation: escalationPolicyForStrike(row.current_strikes),
  }))

  return {
    installed: true,
    reports: enrichedReports,
    appeals,
    counts: {
      pending_reports: enrichedReports.length,
      pending_appeals: appeals.length,
      overdue_appeals: appeals.filter((a) => a.is_overdue).length,
    },
  }
}

export async function resolveLiveReport(adminId, body = {}) {
  await requireSchema()
  const reportId = requireUuid(body.report_id, 'report_id')
  const decision = String(body.decision || '').trim().toLowerCase()
  if (!['confirm', 'dismiss'].includes(decision)) {
    throw fail(400, 'Choose confirm or dismiss.')
  }
  const note = String(body.note || '').trim().slice(0, 1000)

  const client = await getClient()
  let report
  let moderationAction = null
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT * FROM live_reports WHERE id = $1 FOR UPDATE`,
      [reportId],
    )
    report = rows[0]
    if (!report) throw fail(404, 'Live report not found.')
    if (report.status !== 'pending') {
      throw fail(409, 'This Live report has already been reviewed.')
    }
    if (report.reported_user_id === adminId) {
      throw fail(403, 'Another admin must review a report involving your own account.')
    }

    if (decision === 'dismiss') {
      const { rows: updated } = await client.query(
        `UPDATE live_reports
         SET status = 'dismissed', reviewed_by = $2, admin_note = $3, reviewed_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [reportId, adminId, note || null],
      )
      report = updated[0]
    } else {
      await client.query(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, [report.reported_user_id])
      await expireElapsedRestrictions(client, report.reported_user_id)
      const { rows: countRows } = await client.query(
        `SELECT COUNT(*)::int AS strikes
         FROM live_moderation_actions
         WHERE user_id = $1 AND status <> 'overturned'`,
        [report.reported_user_id],
      )
      const policy = escalationPolicyForStrike(countRows[0]?.strikes || 0)
      const actionReason = note || report.details || `Confirmed Live report (${report.reason.replace(/_/g, ' ')})`
      const { rows: actionRows } = await client.query(
        `INSERT INTO live_moderation_actions
           (user_id, report_id, strike_level, action_type, restriction_scope, restriction_until, status, reason, admin_id)
         VALUES (
           $1, $2, $3, $4, $5,
           CASE WHEN $6::int > 0 THEN NOW() + make_interval(hours => $6::int) ELSE NULL END,
           'active', $7, $8
         )
         RETURNING *`,
        [
          report.reported_user_id,
          report.id,
          policy.strike_level,
          policy.action_type,
          policy.restriction_scope,
          policy.restriction_hours,
          actionReason.slice(0, 1000),
          adminId,
        ],
      )
      moderationAction = actionRows[0]

      const { rows: updated } = await client.query(
        `UPDATE live_reports
         SET status = 'confirmed', moderation_action_id = $2, reviewed_by = $3, admin_note = $4, reviewed_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [reportId, moderationAction.id, adminId, note || null],
      )
      report = updated[0]
    }

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'resolve_live_report', 'live_report', $2, $3::jsonb)`,
      [
        adminId,
        reportId,
        JSON.stringify({
          decision,
          reported_user_id: report.reported_user_id,
          moderation_action_id: moderationAction?.id || null,
          strike_level: moderationAction?.strike_level || null,
          action_type: moderationAction?.action_type || null,
          note: note || null,
        }),
      ],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  if (moderationAction) {
    const titleMap = {
      warning: 'Live moderation warning issued',
      inquire_24h: '24-hour Inquire restriction applied',
      live_7d: '7-day Live restriction applied',
    }
    const bodyMap = {
      warning: 'An admin confirmed a Live policy report on your account. You may appeal within 48 hours of review.',
      inquire_24h: 'Second confirmed Live warning: private Inquire messages are restricted for 24 hours. You may submit an appeal.',
      live_7d: 'Third confirmed Live pattern: Live broadcasting is restricted for 7 days. You may submit an appeal.',
    }
    await notifyUser({
      userId: report.reported_user_id,
      type: 'live_moderation',
      title: titleMap[moderationAction.action_type] || 'Live moderation update',
      body: bodyMap[moderationAction.action_type] || moderationAction.reason,
      linkUrl: '/live',
      metadata: {
        moderation_action_id: moderationAction.id,
        strike_level: moderationAction.strike_level,
        action_type: moderationAction.action_type,
        restriction_until: moderationAction.restriction_until,
      },
    })
  }

  return { ok: true, report, moderation_action: moderationAction }
}

export async function resolveModerationAppeal(adminId, body = {}) {
  await requireSchema()
  const appealId = requireUuid(body.appeal_id, 'appeal_id')
  const decision = String(body.decision || '').trim().toLowerCase()
  if (!['approve', 'deny'].includes(decision)) {
    throw fail(400, 'Choose approve or deny.')
  }
  const note = String(body.note || '').trim().slice(0, 1000)

  const client = await getClient()
  let appeal
  let moderationAction
  let slaMet = true
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT ap.*, a.user_id AS action_owner_id, a.action_type, a.strike_level
       FROM live_moderation_appeals ap
       JOIN live_moderation_actions a ON a.id = ap.moderation_action_id
       WHERE ap.id = $1
       FOR UPDATE OF ap, a`,
      [appealId],
    )
    const row = rows[0]
    if (!row) throw fail(404, 'Moderation appeal not found.')
    if (row.status !== 'pending') throw fail(409, 'This appeal has already been resolved.')
    if (row.user_id === adminId) throw fail(403, 'Another admin must review your own appeal.')

    slaMet = new Date(row.due_at).getTime() >= Date.now()
    const nextStatus = decision === 'approve' ? 'approved' : 'denied'

    const { rows: updatedAppeal } = await client.query(
      `UPDATE live_moderation_appeals
       SET status = $2, reviewed_at = NOW(), reviewed_by = $3, resolution_note = $4
       WHERE id = $1
       RETURNING *`,
      [appealId, nextStatus, adminId, note || null],
    )
    appeal = updatedAppeal[0]

    if (decision === 'approve') {
      const { rows: lifted } = await client.query(
        `UPDATE live_moderation_actions
         SET status = 'overturned', lifted_at = NOW(), lifted_by = $2
         WHERE id = $1
         RETURNING *`,
        [row.moderation_action_id, adminId],
      )
      moderationAction = lifted[0]
    } else {
      const { rows: kept } = await client.query(
        `SELECT * FROM live_moderation_actions WHERE id = $1`,
        [row.moderation_action_id],
      )
      moderationAction = kept[0]
    }

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
       VALUES ($1, 'resolve_live_moderation_appeal', 'live_moderation_appeal', $2, $3::jsonb)`,
      [
        adminId,
        appealId,
        JSON.stringify({
          decision,
          moderation_action_id: row.moderation_action_id,
          user_id: row.user_id,
          sla_met: slaMet,
          note: note || null,
        }),
      ],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  await notifyUser({
    userId: appeal.user_id,
    type: 'live_moderation_appeal',
    title: decision === 'approve' ? 'Your Live moderation appeal was approved' : 'Your Live moderation appeal was denied',
    body: decision === 'approve'
      ? 'The warning/restriction has been overturned and lifted.'
      : note || 'The original moderation decision remains in place.',
    linkUrl: '/live',
    metadata: {
      appeal_id: appeal.id,
      moderation_action_id: appeal.moderation_action_id,
      decision,
    },
  })

  return { ok: true, appeal, moderation_action: moderationAction, sla_met: slaMet }
}
