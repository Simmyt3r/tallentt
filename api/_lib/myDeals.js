import { randomUUID } from 'node:crypto'
import { getClient, query } from './db.js'
import { bookingError, requireBookingId, requireAmount, assertOfferWithinRange, messageText } from './bookingRules.js'
import { notifyUser, notifyUserWithQuery } from './notifications.js'
import { dispatchStoredNotifications } from './pushNotifications.js'
import { emitLiveEvent } from './liveRealtime.js'

function displayName(row, prefix, fallback) {
  if (row?.[`${prefix}_full_name`]) return row[`${prefix}_full_name`]
  const username = row?.[`${prefix}_username`]
  if (!username) return fallback
  const role = row?.[`${prefix}_role`]
  const isClient = role ? role === 'client' : prefix === 'client'
  return isClient ? username : `^${username}`
}

export function emitMyDealsEvent(userIds, reason = 'changed') {
  for (const userId of [...new Set((userIds || []).filter(Boolean))]) {
    emitLiveEvent(userId, 'myDeals', { reason })
  }
}


const DEAL_TABS = new Set(['incoming', 'outgoing', 'active', 'history'])
const DEAL_ROLES = new Set(['all', 'talent', 'client'])
const DEAL_FILTERS = new Set(['all', 'booking', 'application', 'negotiating', 'sealed', 'unread', 'cancelled'])

function parseDealsCursor(before) {
  if (!before) return null
  if (typeof before !== 'string') throw bookingError(400, 'Invalid deals cursor.')
  const pipe = before.indexOf('|')
  if (pipe > 0) {
    const iso = before.slice(0, pipe)
    const id = before.slice(pipe + 1)
    requireBookingId(id)
    const parsed = new Date(iso)
    if (Number.isNaN(parsed.getTime())) throw bookingError(400, 'Invalid deals cursor.')
    return { ts: parsed.toISOString(), id }
  }
  requireBookingId(before)
  return { ts: null, id: before }
}

export async function upsertDealReadState(dbQuery, userId, dealKind, dealId) {
  if (!userId || !dealId || !['escrow', 'application'].includes(dealKind)) return
  const { rows } = await dbQuery("SELECT to_regclass('deal_read_states') AS rel")
  if (!rows[0]?.rel) return
  await dbQuery(
    `INSERT INTO deal_read_states (user_id, deal_kind, deal_id, last_read_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id, deal_kind, deal_id)
     DO UPDATE SET last_read_at = GREATEST(deal_read_states.last_read_at, EXCLUDED.last_read_at)`,
    [userId, dealKind, dealId],
  )
}

export async function markDealRead(userId, dealKind, dealId) {
  if (!['escrow', 'application'].includes(dealKind)) {
    throw bookingError(400, 'Choose a valid deal type.')
  }
  requireBookingId(dealId)

  let linkedEscrowId = dealKind === 'escrow' ? dealId : null
  let linkedAppId = dealKind === 'application' ? dealId : null

  if (dealKind === 'escrow') {
    const { rows } = await query(
      `SELECT id, application_id FROM escrows WHERE id = $1 AND (client_id = $2 OR talent_id = $2)`,
      [dealId, userId],
    )
    if (!rows[0]) throw bookingError(404, 'Deal not found.')
    linkedAppId = rows[0].application_id || null
  } else {
    const { rows } = await query(
      `SELECT a.id, e.id AS escrow_id
       FROM applications a
       JOIN hats h ON h.id = a.hat_id
       LEFT JOIN escrows e ON e.application_id = a.id
       WHERE a.id = $1 AND (a.applicant_id = $2 OR h.user_id = $2)`,
      [dealId, userId],
    )
    if (!rows[0]) throw bookingError(404, 'Application not found.')
    linkedEscrowId = rows[0].escrow_id || null
  }

  await upsertDealReadState(query, userId, dealKind, dealId)
  if (dealKind === 'escrow' && linkedAppId) {
    await upsertDealReadState(query, userId, 'application', linkedAppId)
  } else if (dealKind === 'application' && linkedEscrowId) {
    await upsertDealReadState(query, userId, 'escrow', linkedEscrowId)
  }

  await query(
    `UPDATE notifications SET read_at = COALESCE(read_at, NOW())
     WHERE user_id = $1 AND read_at IS NULL
       AND (
         ($2::uuid IS NOT NULL AND metadata->>'escrow_id' = $2::text)
         OR ($3::uuid IS NOT NULL AND metadata->>'application_id' = $3::text)
       )`,
    [userId, linkedEscrowId, linkedAppId],
  )

  emitMyDealsEvent([userId], 'deal_read')
  return { ok: true, deal_kind: dealKind, deal_id: dealId }
}

export async function getApplicationDealDetail(userId, applicationId, { markRead = false } = {}) {
  requireBookingId(applicationId)
  const { rows: linked } = await query(
    `SELECT id FROM escrows
     WHERE application_id = $1 AND (client_id = $2 OR talent_id = $2)
     ORDER BY created_at DESC LIMIT 1`,
    [applicationId, userId],
  )
  if (linked[0]?.id) {
    return { escrowId: linked[0].id }
  }

  const { rows } = await query(
    `SELECT a.id, a.hat_id, a.applicant_id, a.status, a.message, a.created_at, a.updated_at,
            h.user_id AS owner_id, h.hat_title, h.role AS hat_role, h.category, h.lga,
            h.hiring_duration, h.price_type, h.price_negotiable, h.rate,
            h.price_min, h.price_max, h.currency, h.rate_unit, h.rate_unit_custom,
            owner.username AS owner_username, owner.full_name AS owner_full_name,
            owner.avatar_url AS owner_avatar_url, owner.role AS owner_role, owner.company_suffix AS owner_company_suffix,
            applicant.username AS applicant_username, applicant.full_name AS applicant_full_name,
            applicant.avatar_url AS applicant_avatar_url, applicant.role AS applicant_role, applicant.company_suffix AS applicant_company_suffix
     FROM applications a
     JOIN hats h ON h.id = a.hat_id
     LEFT JOIN users owner ON owner.id = h.user_id
     LEFT JOIN users applicant ON applicant.id = a.applicant_id
     WHERE a.id = $1 AND (a.applicant_id = $2 OR h.user_id = $2)`,
    [applicationId, userId],
  )
  const app = rows[0]
  if (!app) throw bookingError(404, 'Application not found.')

  if (markRead) {
    await upsertDealReadState(query, userId, 'application', applicationId)
    await query(
      `UPDATE notifications SET read_at = COALESCE(read_at, NOW())
       WHERE user_id = $1 AND read_at IS NULL
         AND metadata->>'application_id' = $2::text`,
      [userId, applicationId],
    )
    emitMyDealsEvent([userId], 'deal_read')
  }

  const isClient = userId === app.owner_id
  const peer = isClient
    ? {
        username: app.applicant_username,
        full_name: app.applicant_full_name,
        avatar_url: app.applicant_avatar_url,
        role: app.applicant_role,
        company_suffix: app.applicant_company_suffix,
        email: null,
        phone: null,
      }
    : {
        username: app.owner_username,
        full_name: app.owner_full_name,
        avatar_url: app.owner_avatar_url,
        role: app.owner_role,
        company_suffix: app.owner_company_suffix,
        email: null,
        phone: null,
      }

  return {
    thread: {
      id: null,
      deal_kind: 'application',
      deal_type: 'application',
      application_id: app.id,
      application_status: app.status,
      application_message: app.message || null,
      application_created_at: app.created_at,
      created_at: app.created_at,
      updated_at: app.updated_at,
      hat_id: app.hat_id,
      hat_title: app.hat_title,
      hat_role: app.hat_role || null,
      category: app.category || null,
      hat_lga: app.lga || null,
      hiring_duration: app.hiring_duration || null,
      hat_owner_id: app.owner_id,
      request_kind: 'application',
      price_type: app.price_type,
      price_negotiable: Boolean(app.price_negotiable),
      price_min: app.price_min,
      price_max: app.price_max,
      amount: app.price_type === 'fixed' ? app.rate : null,
      currency: app.currency || 'NGN',
      pay_unit: (app.rate_unit === 'custom' ? app.rate_unit_custom : app.rate_unit) || null,
      status: app.status,
      work_status: app.status,
      work_version: 0,
      start_released_amount: 0,
      is_client: isClient,
      contacts_unlocked: false,
      agreed_at: null,
      peer,
      pending_offer: null,
    },
    cancellation: null,
    messages: [],
    nextCursor: null,
    events: [],
    eventsCursor: null,
  }
}

export async function markAllDealsRead(userId) {
  const { rows: schema } = await query("SELECT to_regclass('deal_read_states') AS rel")
  if (schema[0]?.rel) {
    await query(
      `INSERT INTO deal_read_states (user_id, deal_kind, deal_id, last_read_at)
       SELECT $1, 'escrow', e.id, NOW()
       FROM escrows e
       WHERE e.client_id = $1 OR e.talent_id = $1
       UNION ALL
       SELECT $1, 'application', a.id, NOW()
       FROM applications a
       JOIN hats h ON h.id = a.hat_id
       WHERE a.applicant_id = $1 OR h.user_id = $1
       ON CONFLICT (user_id, deal_kind, deal_id)
       DO UPDATE SET last_read_at = GREATEST(deal_read_states.last_read_at, EXCLUDED.last_read_at)`,
      [userId],
    )
  }
  await query(
    `UPDATE notifications SET read_at = COALESCE(read_at, NOW())
     WHERE user_id = $1 AND read_at IS NULL
       AND (metadata ? 'escrow_id' OR metadata ? 'application_id')`,
    [userId],
  )
  emitMyDealsEvent([userId], 'deal_read')
  return { ok: true }
}

function buildUnifiedDealsCte(hasReadStatesTable) {
  const drsEscrowJoin = hasReadStatesTable
    ? `LEFT JOIN deal_read_states drs ON drs.user_id = $1 AND drs.deal_kind = 'escrow' AND drs.deal_id = e.id`
    : ''
  const drsAppJoin = hasReadStatesTable
    ? `LEFT JOIN deal_read_states drs ON drs.user_id = $1 AND drs.deal_kind = 'application' AND drs.deal_id = a.id`
    : ''
  const escrowLastRead = hasReadStatesTable ? 'drs.last_read_at' : 'NULL::timestamptz'
  const appLastRead = hasReadStatesTable ? 'drs.last_read_at' : 'NULL::timestamptz'

  const escrowSortExpr = `GREATEST(
    e.created_at,
    COALESCE(e.messages_updated_at, e.created_at),
    COALESCE(e.agreed_at, e.created_at),
    COALESCE(e.funded_at, e.created_at),
    COALESCE(e.work_started_at, e.created_at),
    COALESCE(e.released_at, e.created_at),
    COALESCE(a.updated_at, e.created_at)
  )`
  const appSortExpr = `GREATEST(a.created_at, COALESCE(a.updated_at, a.created_at))`

  return `
    WITH unified AS (
      SELECT
        'escrow'::text AS deal_kind,
        e.id AS deal_id,
        e.id AS id,
        e.application_id,
        CASE
          WHEN COALESCE(e.request_kind, 'booking') = 'application' OR e.application_id IS NOT NULL THEN 'application'
          ELSE 'booking'
        END AS deal_type,
        COALESCE(e.request_kind, CASE WHEN e.application_id IS NOT NULL THEN 'application' ELSE 'booking' END) AS request_kind,
        e.hat_id,
        e.client_id,
        e.talent_id,
        h.user_id AS owner_id,
        a.applicant_id,
        CASE WHEN e.client_id = $1 THEN 'client' ELSE 'talent' END AS my_side,
        e.amount,
        CASE
          WHEN e.agreed_at IS NOT NULL OR (h.price_type = 'fixed' AND COALESCE(h.price_negotiable, false) = false) THEN e.amount
          ELSE NULL
        END AS agreed_amount,
        e.status,
        a.status AS application_status,
        a.message AS application_message,
        a.message AS message,
        e.contacts_unlocked,
        e.created_at,
        a.created_at AS applied_at,
        a.updated_at,
        e.funded_at,
        e.released_at,
        e.work_status,
        e.work_version,
        e.start_released_amount,
        e.work_started_at,
        COALESCE(e.currency, h.currency, 'NGN') AS deal_currency,
        h.currency,
        e.pay_unit,
        e.agreed_at,
        e.checkout_locked_at,
        CASE
          WHEN e.status = 'not_funded' AND COALESCE(e.contacts_unlocked, false) = false THEN 'pending'
          ELSE 'accepted'
        END AS request_state,
        (e.status IN ('cancelled', 'refunded') OR COALESCE(a.status, '') IN ('rejected', 'withdrawn')) AS is_cancelled,
        (
          NOT (e.status IN ('cancelled', 'refunded') OR COALESCE(a.status, '') IN ('rejected', 'withdrawn'))
          AND e.status = 'not_funded'
          AND e.checkout_locked_at IS NULL
          AND (h.price_type = 'range' OR COALESCE(h.price_negotiable, false) = true)
          AND e.agreed_at IS NULL
        ) AS is_negotiating,
        (
          NOT (e.status IN ('cancelled', 'refunded') OR COALESCE(a.status, '') IN ('rejected', 'withdrawn'))
          AND (
            e.status IN ('secured', 'released')
            OR (COALESCE(e.contacts_unlocked, false) = true AND (e.agreed_at IS NOT NULL OR h.price_type = 'fixed'))
            OR (e.application_id IS NOT NULL AND a.status = 'accepted')
          )
        ) AS is_sealed,
        ${escrowSortExpr} AS sort_at,
        ${escrowLastRead} AS last_read_at,
        (
          EXISTS (
            SELECT 1 FROM booking_messages bm
            WHERE bm.escrow_id = e.id AND bm.recipient_id = $1 AND bm.read_at IS NULL
              AND bm.created_at > COALESCE(${escrowLastRead}, '-infinity'::timestamptz)
          )
          OR EXISTS (
            SELECT 1 FROM notifications n
            WHERE n.user_id = $1 AND n.read_at IS NULL AND n.deleted_at IS NULL
              AND n.type NOT IN ('booking_sent', 'application_sent')
              AND COALESCE(n.metadata->>'self', 'false') <> 'true'
              AND n.body NOT LIKE 'You %'
              AND (
                n.metadata->>'escrow_id' = e.id::text
                OR (e.application_id IS NOT NULL AND n.metadata->>'application_id' = e.application_id::text)
              )
          )
          OR (${escrowLastRead} IS NOT NULL AND ${escrowSortExpr} > ${escrowLastRead})
          OR (
            ${escrowLastRead} IS NULL
            AND (
              (e.talent_id = $1 AND COALESCE(e.request_kind, 'booking') <> 'application'
               AND e.status = 'not_funded' AND COALESCE(e.contacts_unlocked, false) = false)
              OR (e.application_id IS NOT NULL AND h.user_id = $1 AND COALESCE(a.status, 'pending') = 'pending')
            )
          )
        ) AS is_unread,
        (SELECT po.amount FROM booking_messages po WHERE po.escrow_id = e.id AND po.offer_status = 'pending' ORDER BY po.created_at DESC LIMIT 1) AS pending_offer_amount,
        (SELECT po.sender_id FROM booking_messages po WHERE po.escrow_id = e.id AND po.offer_status = 'pending' ORDER BY po.created_at DESC LIMIT 1) AS pending_offer_sender_id,
        EXISTS (SELECT 1 FROM booking_messages po WHERE po.escrow_id = e.id AND po.offer_status = 'pending') AS has_pending_offer,
        h.hat_title, h.hat_name, h.category, h.hat_type, h.hiring_duration,
        h.lga AS hat_lga, h.role AS hat_role, h.price_type, h.price_negotiable, h.rate, h.price_min, h.price_max,
        client.username AS client_username, client.full_name AS client_full_name,
        client.avatar_url AS client_avatar, client.lga AS client_lga,
        client.role AS client_role, client.company_suffix AS client_company_suffix,
        talent.username AS talent_username, talent.full_name AS talent_full_name,
        talent.avatar_url AS talent_avatar, talent.lga AS talent_lga,
        talent.role AS talent_role, talent.company_suffix AS talent_company_suffix,
        owner.username AS owner_username, owner.full_name AS owner_full_name,
        owner.avatar_url AS owner_avatar, owner.lga AS owner_lga,
        owner.role AS owner_role, owner.company_suffix AS owner_company_suffix,
        applicant.username AS applicant_username, applicant.full_name AS applicant_full_name,
        applicant.avatar_url AS applicant_avatar, applicant.lga AS applicant_lga,
        applicant.role AS applicant_role, applicant.company_suffix AS applicant_company_suffix,
        (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) AS hat_thumbnail
      FROM escrows e
      JOIN hats h ON h.id = e.hat_id
      LEFT JOIN applications a ON a.id = e.application_id
      LEFT JOIN users client ON client.id = e.client_id
      LEFT JOIN users talent ON talent.id = e.talent_id
      LEFT JOIN users owner ON owner.id = h.user_id
      LEFT JOIN users applicant ON applicant.id = a.applicant_id
      ${drsEscrowJoin}
      WHERE (e.client_id = $1 OR e.talent_id = $1)

      UNION ALL

      SELECT
        'application'::text AS deal_kind,
        a.id AS deal_id,
        NULL::uuid AS id,
        a.id AS application_id,
        'application'::text AS deal_type,
        'application'::text AS request_kind,
        a.hat_id,
        h.user_id AS client_id,
        a.applicant_id AS talent_id,
        h.user_id AS owner_id,
        a.applicant_id,
        CASE WHEN a.applicant_id = $1 THEN 'talent' ELSE 'client' END AS my_side,
        CASE WHEN h.price_type = 'fixed' THEN h.rate ELSE NULL END AS amount,
        NULL::int AS agreed_amount,
        a.status AS status,
        a.status AS application_status,
        a.message AS application_message,
        a.message AS message,
        false AS contacts_unlocked,
        a.created_at,
        a.created_at AS applied_at,
        a.updated_at,
        NULL::timestamptz AS funded_at,
        NULL::timestamptz AS released_at,
        'in_progress'::text AS work_status,
        0 AS work_version,
        0 AS start_released_amount,
        NULL::timestamptz AS work_started_at,
        COALESCE(h.currency, 'NGN') AS deal_currency,
        h.currency,
        CASE WHEN h.rate_unit = 'custom' THEN h.rate_unit_custom ELSE h.rate_unit END AS pay_unit,
        NULL::timestamptz AS agreed_at,
        NULL::timestamptz AS checkout_locked_at,
        a.status AS request_state,
        (a.status IN ('rejected', 'withdrawn')) AS is_cancelled,
        (a.status = 'pending' AND (h.price_type = 'range' OR COALESCE(h.price_negotiable, false) = true)) AS is_negotiating,
        (a.status = 'accepted') AS is_sealed,
        ${appSortExpr} AS sort_at,
        ${appLastRead} AS last_read_at,
        (
          EXISTS (
            SELECT 1 FROM notifications n
            WHERE n.user_id = $1 AND n.read_at IS NULL AND n.deleted_at IS NULL
              AND n.type NOT IN ('booking_sent', 'application_sent')
              AND COALESCE(n.metadata->>'self', 'false') <> 'true'
              AND n.body NOT LIKE 'You %'
              AND n.metadata->>'application_id' = a.id::text
          )
          OR (${appLastRead} IS NOT NULL AND ${appSortExpr} > ${appLastRead})
          OR (${appLastRead} IS NULL AND h.user_id = $1 AND a.status = 'pending')
        ) AS is_unread,
        NULL::int AS pending_offer_amount,
        NULL::uuid AS pending_offer_sender_id,
        false AS has_pending_offer,
        h.hat_title, h.hat_name, h.category, h.hat_type, h.hiring_duration,
        h.lga AS hat_lga, h.role AS hat_role, h.price_type, h.price_negotiable, h.rate, h.price_min, h.price_max,
        owner.username AS client_username, owner.full_name AS client_full_name,
        owner.avatar_url AS client_avatar, owner.lga AS client_lga,
        owner.role AS client_role, owner.company_suffix AS client_company_suffix,
        applicant.username AS talent_username, applicant.full_name AS talent_full_name,
        applicant.avatar_url AS talent_avatar, applicant.lga AS talent_lga,
        applicant.role AS talent_role, applicant.company_suffix AS talent_company_suffix,
        owner.username AS owner_username, owner.full_name AS owner_full_name,
        owner.avatar_url AS owner_avatar, owner.lga AS owner_lga,
        owner.role AS owner_role, owner.company_suffix AS owner_company_suffix,
        applicant.username AS applicant_username, applicant.full_name AS applicant_full_name,
        applicant.avatar_url AS applicant_avatar, applicant.lga AS applicant_lga,
        applicant.role AS applicant_role, applicant.company_suffix AS applicant_company_suffix,
        (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) AS hat_thumbnail
      FROM applications a
      JOIN hats h ON h.id = a.hat_id
      LEFT JOIN users owner ON owner.id = h.user_id
      LEFT JOIN users applicant ON applicant.id = a.applicant_id
      ${drsAppJoin}
      WHERE (a.applicant_id = $1 OR h.user_id = $1)
        AND NOT EXISTS (SELECT 1 FROM escrows e WHERE e.application_id = a.id)
    ),
    searched AS (
      SELECT *
      FROM unified u
      WHERE ($2::text = '' OR POSITION(LOWER($2::text) IN LOWER(CONCAT_WS(' ',
        u.hat_title,
        u.category,
        u.deal_type,
        u.status,
        u.application_status,
        u.work_status,
        u.client_username,
        u.client_full_name,
        u.talent_username,
        u.talent_full_name,
        u.application_message,
        COALESCE(u.amount::text, '')
      ))) > 0)
        AND ($3::text = 'all' OR u.my_side = $3::text)
    )
  `
}

export async function getMyDealsCount(userId) {
  const { rows: drsSchema } = await query("SELECT to_regclass('deal_read_states') AS rel")
  const cte = buildUnifiedDealsCte(Boolean(drsSchema[0]?.rel))
  const { rows } = await query(
    `${cte}
     SELECT
       COUNT(*) FILTER (
         WHERE (deal_type = 'booking' AND status = 'not_funded' AND COALESCE(contacts_unlocked, false) = false)
            OR (deal_type = 'application' AND COALESCE(application_status, status) = 'pending')
       )::int AS pending_count,
       COUNT(*) FILTER (WHERE is_unread)::int AS unread_count
     FROM searched`,
    [userId, '', 'all'],
  )
  return {
    pendingCount: Number(rows[0]?.pending_count || 0),
    unreadCount: Number(rows[0]?.unread_count || 0),
  }
}

export async function getMyDealsPage(
  userId,
  { filter = null, search = '', role = 'all', tab = null, before = null, limit = 30 } = {},
) {
  const normalizedRole = role || 'all'
  if (!DEAL_ROLES.has(normalizedRole)) throw bookingError(400, 'Choose All, Talent, or Client mode.')
  const normalizedFilter = filter ? String(filter).toLowerCase() : null
  if (normalizedFilter && !DEAL_FILTERS.has(normalizedFilter)) {
    throw bookingError(400, 'Choose a valid My Deals filter.')
  }
  const normalizedTab = !normalizedFilter && tab ? String(tab).toLowerCase() : null
  if (normalizedTab && !DEAL_TABS.has(normalizedTab)) {
    throw bookingError(400, 'Choose a valid My Deals tab.')
  }

  const cursor = parseDealsCursor(before)
  const cleanSearch = String(search || '').trim().replace(/^[@^]+/, '').slice(0, 100)
  const pageSize = Math.min(Math.max(Number(limit) || 30, 1), 50)

  const { rows: drsSchema } = await query("SELECT to_regclass('deal_read_states') AS rel")
  const cte = buildUnifiedDealsCte(Boolean(drsSchema[0]?.rel))

  let filterClause = 'TRUE'
  if (normalizedTab) {
    const legacyRole = normalizedRole === 'all' ? 'talent' : normalizedRole
    if (normalizedTab === 'history') {
      filterClause = `u.my_side = '${legacyRole}' AND u.status IN ('released', 'refunded', 'cancelled')`
    } else if (normalizedTab === 'active') {
      filterClause = `u.my_side = '${legacyRole}' AND u.status IN ('not_funded', 'secured') AND COALESCE(u.contacts_unlocked, false) = true`
    } else if ((legacyRole === 'talent' && normalizedTab === 'outgoing') || (legacyRole === 'client' && normalizedTab === 'incoming')) {
      filterClause = `u.my_side = '${legacyRole}' AND u.deal_type = 'application' AND COALESCE(u.application_status, u.status) = 'pending'`
    } else {
      filterClause = `u.my_side = '${legacyRole}' AND u.deal_type = 'booking' AND u.status = 'not_funded' AND COALESCE(u.contacts_unlocked, false) = false`
    }
  } else {
    const activeFilter = normalizedFilter || 'all'
    if (activeFilter === 'booking') filterClause = `u.deal_type = 'booking'`
    else if (activeFilter === 'application') filterClause = `u.deal_type = 'application'`
    else if (activeFilter === 'negotiating') filterClause = `u.is_negotiating = true`
    else if (activeFilter === 'sealed') filterClause = `u.is_sealed = true`
    else if (activeFilter === 'unread') filterClause = `u.is_unread = true`
    else if (activeFilter === 'cancelled') filterClause = `u.is_cancelled = true`
  }

  const cursorPredicate = cursor
    ? cursor.ts
      ? `AND (u.sort_at < $4::timestamptz OR (u.sort_at = $4::timestamptz AND u.deal_id < $5::uuid))`
      : `AND EXISTS (
           SELECT 1 FROM searched ref WHERE ref.deal_id = $5::uuid
             AND (u.sort_at < ref.sort_at OR (u.sort_at = ref.sort_at AND u.deal_id < ref.deal_id))
         )`
    : ''

  const listSql = `
    ${cte}
    SELECT *
    FROM searched u
    WHERE ${filterClause}
      ${cursorPredicate}
    ORDER BY u.sort_at DESC, u.deal_id DESC
    LIMIT $${cursor ? 6 : 4}
  `
  const listParams = cursor
    ? [userId, cleanSearch, normalizedRole, cursor.ts, cursor.id, pageSize + 1]
    : [userId, cleanSearch, normalizedRole, pageSize + 1]

  const countsSql = `
    ${cte}
    SELECT
      COUNT(*)::int AS all_count,
      COUNT(*) FILTER (WHERE deal_type = 'booking')::int AS booking_count,
      COUNT(*) FILTER (WHERE deal_type = 'application')::int AS application_count,
      COUNT(*) FILTER (WHERE is_negotiating)::int AS negotiating_count,
      COUNT(*) FILTER (WHERE is_sealed)::int AS sealed_count,
      COUNT(*) FILTER (WHERE is_unread)::int AS unread_count,
      COUNT(*) FILTER (WHERE is_cancelled)::int AS cancelled_count,
      COUNT(*) FILTER (WHERE my_side = 'talent' AND deal_type = 'booking' AND status = 'not_funded' AND COALESCE(contacts_unlocked, false) = false)::int AS talent_incoming,
      COUNT(*) FILTER (WHERE my_side = 'talent' AND deal_type = 'application' AND COALESCE(application_status, status) = 'pending')::int AS talent_outgoing,
      COUNT(*) FILTER (WHERE my_side = 'talent' AND status IN ('not_funded','secured') AND COALESCE(contacts_unlocked, false) = true)::int AS talent_active,
      COUNT(*) FILTER (WHERE my_side = 'talent' AND status IN ('released','refunded','cancelled'))::int AS talent_history,
      COUNT(*) FILTER (WHERE my_side = 'client' AND deal_type = 'application' AND COALESCE(application_status, status) = 'pending')::int AS client_incoming,
      COUNT(*) FILTER (WHERE my_side = 'client' AND deal_type = 'booking' AND status = 'not_funded' AND COALESCE(contacts_unlocked, false) = false)::int AS client_outgoing,
      COUNT(*) FILTER (WHERE my_side = 'client' AND status IN ('not_funded','secured') AND COALESCE(contacts_unlocked, false) = true)::int AS client_active,
      COUNT(*) FILTER (WHERE my_side = 'client' AND status IN ('released','refunded','cancelled'))::int AS client_history
    FROM searched
  `

  const [{ rows }, countsResult] = await Promise.all([
    query(listSql, listParams),
    query(countsSql, [userId, cleanSearch, normalizedRole]),
  ])

  const items = rows.slice(0, pageSize)
  const countsRow = countsResult.rows[0] || {}
  const legacyRoleCounts = normalizedRole === 'client'
    ? {
        incoming: Number(countsRow.client_incoming || 0),
        outgoing: Number(countsRow.client_outgoing || 0),
        active: Number(countsRow.client_active || 0),
        history: Number(countsRow.client_history || 0),
      }
    : {
        incoming: Number(countsRow.talent_incoming || 0),
        outgoing: Number(countsRow.talent_outgoing || 0),
        active: Number(countsRow.talent_active || 0),
        history: Number(countsRow.talent_history || 0),
      }

  const counts = {
    all: Number(countsRow.all_count || 0),
    booking: Number(countsRow.booking_count || 0),
    application: Number(countsRow.application_count || 0),
    negotiating: Number(countsRow.negotiating_count || 0),
    sealed: Number(countsRow.sealed_count || 0),
    unread: Number(countsRow.unread_count || 0),
    cancelled: Number(countsRow.cancelled_count || 0),
    ...legacyRoleCounts,
  }

  const last = items[items.length - 1]
  const nextCursor = rows.length > pageSize && last
    ? `${new Date(last.sort_at || last.created_at).toISOString()}|${last.deal_id || last.id || last.application_id}`
    : null

  return {
    items,
    counts,
    filter: normalizedTab ? null : (normalizedFilter || 'all'),
    search: cleanSearch,
    nextCursor,
  }
}

export async function getMyDeals(userId) {
  const [bookingResult, applicationResult] = await Promise.all([
    query(
      `SELECT e.id, e.hat_id, e.client_id, e.talent_id, e.amount, e.status, e.contacts_unlocked,
              e.created_at, e.funded_at, e.released_at, e.work_status, e.work_version, e.start_released_amount,
              e.work_started_at, e.request_kind, e.application_id,
              e.currency AS deal_currency, e.pay_unit, e.agreed_at,
              (SELECT po.amount FROM booking_messages po WHERE po.escrow_id = e.id AND po.offer_status = 'pending' ORDER BY po.created_at DESC LIMIT 1) AS pending_offer_amount,
              (SELECT po.sender_id FROM booking_messages po WHERE po.escrow_id = e.id AND po.offer_status = 'pending' ORDER BY po.created_at DESC LIMIT 1) AS pending_offer_sender_id,
              CASE
                WHEN e.status = 'not_funded' AND COALESCE(e.contacts_unlocked, false) = false THEN 'pending'
                ELSE 'accepted'
              END AS request_state,
              h.hat_title, h.hat_name, h.category, h.hat_type, h.hiring_duration,
              h.lga AS hat_lga, h.currency, h.role AS hat_role, h.price_type, h.price_negotiable, h.price_min, h.price_max,
              client.username AS client_username, client.full_name AS client_full_name,
              client.avatar_url AS client_avatar, client.lga AS client_lga,
              client.role AS client_role, client.company_suffix AS client_company_suffix,
              talent.username AS talent_username, talent.full_name AS talent_full_name,
              talent.avatar_url AS talent_avatar, talent.lga AS talent_lga,
              talent.role AS talent_role, talent.company_suffix AS talent_company_suffix,
              (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) AS hat_thumbnail
       FROM escrows e
       JOIN hats h ON h.id = e.hat_id
       LEFT JOIN users client ON client.id = e.client_id
       LEFT JOIN users talent ON talent.id = e.talent_id
       WHERE (e.client_id = $1 OR e.talent_id = $1)
         AND e.status IN ('not_funded','secured')
       ORDER BY e.created_at DESC`,
      [userId],
    ),
    query(
      `SELECT a.id AS application_id, a.hat_id, a.applicant_id, a.status, a.message,
              a.created_at AS applied_at, a.updated_at,
              h.user_id AS owner_id, h.hat_title, h.hat_name, h.category, h.hat_type,
              h.hiring_duration, h.lga AS hat_lga, h.currency, h.role AS hat_role,
              h.price_type, h.price_negotiable, h.rate, h.price_min, h.price_max,
              deal.id AS negotiation_escrow_id, deal.amount AS agreed_amount, deal.agreed_at,
              deal.currency AS deal_currency, deal.pay_unit,
              (SELECT po.amount FROM booking_messages po WHERE po.escrow_id = deal.id AND po.offer_status = 'pending' ORDER BY po.created_at DESC LIMIT 1) AS pending_offer_amount,
              (SELECT po.sender_id FROM booking_messages po WHERE po.escrow_id = deal.id AND po.offer_status = 'pending' ORDER BY po.created_at DESC LIMIT 1) AS pending_offer_sender_id,
              EXISTS (SELECT 1 FROM booking_messages po WHERE po.escrow_id = deal.id AND po.offer_status = 'pending') AS has_pending_offer,
              owner.username AS owner_username, owner.full_name AS owner_full_name,
              owner.avatar_url AS owner_avatar, owner.lga AS owner_lga,
              owner.role AS owner_role, owner.company_suffix AS owner_company_suffix,
              applicant.username AS applicant_username, applicant.full_name AS applicant_full_name,
              applicant.avatar_url AS applicant_avatar, applicant.lga AS applicant_lga,
              applicant.role AS applicant_role, applicant.company_suffix AS applicant_company_suffix,
              (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) AS hat_thumbnail
       FROM applications a
       JOIN hats h ON h.id = a.hat_id
       LEFT JOIN escrows deal ON deal.application_id = a.id AND deal.status IN ('not_funded','secured')
       LEFT JOIN users owner ON owner.id = h.user_id
       LEFT JOIN users applicant ON applicant.id = a.applicant_id
       WHERE (a.applicant_id = $1 OR h.user_id = $1)
         AND a.status NOT IN ('rejected','withdrawn')
       ORDER BY a.created_at DESC`,
      [userId],
    ),
  ])

  const bookings = bookingResult.rows
  const applications = applicationResult.rows
  const pendingCount =
    bookings.filter((item) => item.request_kind !== 'application' && item.request_state === 'pending').length +
    applications.filter((item) => item.status === 'pending').length

  return { bookings, applications, pendingCount }
}

async function bookingSnapshot(escrowId) {
  const { rows } = await query(
    `SELECT e.id, e.hat_id, e.client_id, e.talent_id, e.amount, e.status, e.contacts_unlocked,
            h.hat_title,
            client.username AS client_username, client.full_name AS client_full_name, client.role AS client_role,
            talent.username AS talent_username, talent.full_name AS talent_full_name, talent.role AS talent_role
     FROM escrows e
     LEFT JOIN hats h ON h.id = e.hat_id
     LEFT JOIN users client ON client.id = e.client_id
     LEFT JOIN users talent ON talent.id = e.talent_id
     WHERE e.id = $1`,
    [escrowId],
  )
  return rows[0] || null
}

export async function writeBookingCreatedNotifications(client, escrowId) {
  const runQuery = (sql, params) => client.query(sql, params)
  const { rows } = await runQuery(
    `SELECT e.id, e.hat_id, e.client_id, e.talent_id,
            h.hat_title,
            client_user.username AS client_username, client_user.full_name AS client_full_name, client_user.role AS client_role,
            talent_user.username AS talent_username, talent_user.full_name AS talent_full_name, talent_user.role AS talent_role
     FROM escrows e
     LEFT JOIN hats h ON h.id = e.hat_id
     LEFT JOIN users client_user ON client_user.id = e.client_id
     LEFT JOIN users talent_user ON talent_user.id = e.talent_id
     WHERE e.id = $1`,
    [escrowId],
  )
  const booking = rows[0]
  if (!booking) throw bookingError(500, 'Booking was created but could not be read back.')

  const clientName = displayName(booking, 'client', 'A client')
  const talentName = displayName(booking, 'talent', 'the talent')
  const title = booking.hat_title || 'this Hat'

  const firstNotice = await notifyUserWithQuery(runQuery, {
    userId: booking.talent_id,
    type: 'booking_requested',
    title: 'New booking request',
    body: `${clientName} wants to book you for ${title}.`,
    linkUrl: `/deals/${booking.id}?role=talent`,
    metadata: { escrow_id: booking.id, hat_id: booking.hat_id },
  })
  const secondNotice = await notifyUserWithQuery(runQuery, {
    userId: booking.client_id,
    type: 'booking_sent',
    title: 'Booking request sent',
    body: `Your booking request for ${title} was sent to ${talentName}.`,
    linkUrl: `/deals/${booking.id}?role=client`,
    metadata: { escrow_id: booking.id, hat_id: booking.hat_id },
  })
  const notifications = [firstNotice, secondNotice]

  await upsertDealReadState(runQuery, booking.client_id, 'escrow', booking.id)
  return { ...booking, pushNotifications: notifications.filter(Boolean) }
}

export async function notifyBookingCreated(escrowId) {
  try {
    const booking = await bookingSnapshot(escrowId)
    if (!booking) return null
    const clientName = displayName(booking, 'client', 'A client')
    const talentName = displayName(booking, 'talent', 'the talent')
    const title = booking.hat_title || 'this Hat'

    await Promise.all([
      notifyUser({
        userId: booking.talent_id,
        type: 'booking_requested',
        title: 'New booking request',
        body: `${clientName} wants to book you for ${title}.`,
        linkUrl: `/deals/${booking.id}?role=talent`,
        metadata: { escrow_id: booking.id, hat_id: booking.hat_id },
      }),
      notifyUser({
        userId: booking.client_id,
        type: 'booking_sent',
        title: 'Booking request sent',
        body: `Your booking request for ${title} was sent to ${talentName}.`,
        linkUrl: `/deals/${booking.id}?role=client`,
        metadata: { escrow_id: booking.id, hat_id: booking.hat_id },
      }),
    ])
    emitMyDealsEvent([booking.client_id, booking.talent_id], 'booking_requested')
    return true
  } catch (error) {
    console.error('booking request notification failed:', error)
    return null
  }
}

export async function respondBookingRequest(userId, escrowId, status) {
  requireBookingId(escrowId)
  if (!['accepted', 'rejected', 'pending'].includes(status)) {
    throw bookingError(400, 'Choose a valid booking response.')
  }

  const client = await getClient()
  let booking
  let changed = false
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT e.*, h.hat_title, h.price_type, h.price_negotiable,
              client_user.username AS client_username, client_user.full_name AS client_full_name, client_user.role AS client_role,
              talent_user.username AS talent_username, talent_user.full_name AS talent_full_name, talent_user.role AS talent_role
       FROM escrows e
       JOIN hats h ON h.id = e.hat_id
       LEFT JOIN users client_user ON client_user.id = e.client_id
       LEFT JOIN users talent_user ON talent_user.id = e.talent_id
       WHERE e.id = $1 FOR UPDATE OF e`,
      [escrowId],
    )
    booking = rows[0]
    if (!booking) throw bookingError(404, 'Booking request not found.')
    if (booking.talent_id !== userId) {
      throw bookingError(403, 'Only the requested talent can respond to this booking.')
    }

    if (status === 'accepted') {
      if (booking.status !== 'not_funded') {
        throw bookingError(409, 'This booking request is already closed.')
      }
      if (booking.price_type === 'range' || booking.price_negotiable) {
        const { rows: pending } = await client.query(
          `SELECT id FROM booking_messages WHERE escrow_id = $1 AND offer_status = 'pending'`,
          [escrowId],
        )
        if (pending[0] || !booking.agreed_at) {
          throw bookingError(409, 'Agree the Range price before accepting this booking request.')
        }
      }
      if (!booking.contacts_unlocked) {
        const updated = await client.query(
          `UPDATE escrows SET contacts_unlocked = true WHERE id = $1 RETURNING *`,
          [escrowId],
        )
        booking = { ...booking, ...updated.rows[0] }
        changed = true
      }
    } else if (status === 'rejected') {
      if (booking.status !== 'not_funded' || booking.contacts_unlocked) {
        throw bookingError(409, 'Only a pending booking request can be rejected.')
      }
      const updated = await client.query(
        `UPDATE escrows SET status = 'cancelled', contacts_unlocked = false WHERE id = $1 RETURNING *`,
        [escrowId],
      )
      booking = { ...booking, ...updated.rows[0] }
      changed = true
    } else {
      if (booking.status === 'cancelled') {
        if (booking.request_kind === 'application' || booking.application_id) {
          throw bookingError(409, 'Application deals cannot be restored here.')
        }
        const { rows: cancelSchema } = await client.query("SELECT to_regclass('deal_cancellation_records') AS rel")
        if (cancelSchema[0]?.rel) {
          const { rows: formalCancel } = await client.query(
            `SELECT escrow_id FROM deal_cancellation_records WHERE escrow_id = $1 LIMIT 1`,
            [escrowId],
          )
          if (formalCancel[0]) {
            throw bookingError(409, 'A formally cancelled deal cannot be restored.')
          }
        }
        const updated = await client.query(
          `UPDATE escrows SET status = 'not_funded', contacts_unlocked = false WHERE id = $1 RETURNING *`,
          [escrowId],
        )
        booking = { ...booking, ...updated.rows[0] }
        changed = true
      } else if (!(booking.status === 'not_funded' && !booking.contacts_unlocked)) {
        throw bookingError(409, 'Only a rejected request can be restored.')
      }
    }

    if (changed) {
      await upsertDealReadState(client.query.bind(client), userId, 'escrow', booking.id)
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }

  if (changed) {
    const clientName = displayName(booking, 'client', 'The client')
    const talentName = displayName(booking, 'talent', 'The talent')
    const title = booking.hat_title || 'this Hat'

    if (status === 'accepted') {
      await Promise.all([
        notifyUser({
          userId: booking.client_id,
          type: 'booking_accepted',
          title: 'Booking accepted',
          body: `${talentName} accepted your booking request for ${title}.`,
          linkUrl: `/deals/${booking.id}?role=client`,
          metadata: { escrow_id: booking.id, hat_id: booking.hat_id, status },
        }),
        notifyUser({
          userId: booking.talent_id,
          type: 'booking_accepted',
          title: 'Booking accepted',
          body: `You accepted ${clientName}'s booking request for ${title}.`,
          linkUrl: `/deals/${booking.id}?role=talent`,
          metadata: { escrow_id: booking.id, hat_id: booking.hat_id, status },
        }),
      ])
    } else if (status === 'rejected') {
      await Promise.all([
        notifyUser({
          userId: booking.client_id,
          type: 'booking_rejected',
          title: 'Booking rejected',
          body: `${talentName} declined your booking request for ${title}.`,
          linkUrl: `/deals/${booking.id}?role=client`,
          metadata: { escrow_id: booking.id, hat_id: booking.hat_id, status },
        }),
        notifyUser({
          userId: booking.talent_id,
          type: 'booking_rejected',
          title: 'Booking rejected',
          body: `You declined ${clientName}'s booking request for ${title}.`,
          linkUrl: `/deals/${booking.id}?role=talent`,
          metadata: { escrow_id: booking.id, hat_id: booking.hat_id, status },
        }),
      ])
    }

    emitMyDealsEvent([booking.client_id, booking.talent_id], `booking_${status}`)
  }

  return { booking }
}

async function applicationSnapshot(applicationId) {
  const { rows } = await query(
    `SELECT a.id AS application_id, a.hat_id, a.applicant_id, a.status,
            h.user_id AS owner_id, h.hat_title,
            deal.id AS deal_id,
            owner.username AS owner_username, owner.full_name AS owner_full_name, owner.role AS owner_role,
            applicant.username AS applicant_username, applicant.full_name AS applicant_full_name, applicant.role AS applicant_role
     FROM applications a
     JOIN hats h ON h.id = a.hat_id
     LEFT JOIN escrows deal ON deal.application_id = a.id
     LEFT JOIN users owner ON owner.id = h.user_id
     LEFT JOIN users applicant ON applicant.id = a.applicant_id
     WHERE a.id = $1`,
    [applicationId],
  )
  return rows[0] || null
}

export async function writeApplicationCreatedNotifications(client, applicationId) {
  const runQuery = (sql, params) => client.query(sql, params)
  const { rows } = await runQuery(
    `SELECT a.id AS application_id, a.hat_id, a.applicant_id,
            h.user_id AS owner_id, h.hat_title,
            owner.username AS owner_username, owner.full_name AS owner_full_name, owner.role AS owner_role,
            applicant.username AS applicant_username, applicant.full_name AS applicant_full_name, applicant.role AS applicant_role
     FROM applications a
     JOIN hats h ON h.id = a.hat_id
     LEFT JOIN users owner ON owner.id = h.user_id
     LEFT JOIN users applicant ON applicant.id = a.applicant_id
     WHERE a.id = $1`,
    [applicationId],
  )
  const app = rows[0]
  if (!app) throw bookingError(500, 'Application was created but could not be read back.')

  const applicantName = displayName(app, 'applicant', 'Someone')
  const ownerName = displayName(app, 'owner', 'the client')
  const title = app.hat_title || 'this Hat'

  const ownerNotice = await notifyUserWithQuery(runQuery, {
    userId: app.owner_id,
    type: 'application_received',
    title: 'New application',
    body: `${applicantName} applied to ${title}.`,
    linkUrl: '/deals?role=client&tab=incoming',
    metadata: { application_id: app.application_id, hat_id: app.hat_id },
  })
  const applicantNotice = await notifyUserWithQuery(runQuery, {
    userId: app.applicant_id,
    type: 'application_sent',
    title: 'Application sent',
    body: `Your application to ${ownerName} for ${title} was sent.`,
    linkUrl: '/deals?role=talent&tab=outgoing',
    metadata: { application_id: app.application_id, hat_id: app.hat_id },
  })
  const notifications = [ownerNotice, applicantNotice]

  return { ...app, pushNotifications: notifications.filter(Boolean) }
}

export async function notifyApplicationCreated(applicationId) {
  try {
    const app = await applicationSnapshot(applicationId)
    if (!app) return null
    const applicantName = displayName(app, 'applicant', 'Someone')
    const ownerName = displayName(app, 'owner', 'the client')
    const title = app.hat_title || 'this Hat'

    await Promise.all([
      notifyUser({
        userId: app.owner_id,
        type: 'application_received',
        title: 'New application',
        body: `${applicantName} applied to ${title}.`,
        linkUrl: '/deals?role=client&tab=incoming',
        metadata: { application_id: app.application_id, hat_id: app.hat_id },
      }),
      notifyUser({
        userId: app.applicant_id,
        type: 'application_sent',
        title: 'Application sent',
        body: `Your application to ${ownerName} for ${title} was sent.`,
        linkUrl: '/deals?role=talent&tab=outgoing',
        metadata: { application_id: app.application_id, hat_id: app.hat_id },
      }),
    ])
    emitMyDealsEvent([app.owner_id, app.applicant_id], 'application_created')
    return true
  } catch (error) {
    console.error('application creation notification failed:', error)
    return null
  }
}

export async function notifyApplicationState(applicationId, status, actor = 'owner') {
  try {
    const app = await applicationSnapshot(applicationId)
    if (!app) return null
    const applicantName = displayName(app, 'applicant', 'The talent')
    const ownerName = displayName(app, 'owner', 'The client')
    const title = app.hat_title || 'this Hat'
    const accepted = status === 'accepted'
    const withdrawn = status === 'withdrawn'
    const restored = status === 'pending'
    const notificationTitle = accepted
      ? 'Application accepted'
      : withdrawn
        ? 'Application withdrawn'
        : restored
          ? 'Application restored'
          : 'Application rejected'

    await Promise.all([
      notifyUser({
        userId: app.applicant_id,
        type: `application_${status}`,
        title: notificationTitle,
        body: accepted
          ? `${ownerName} accepted your application for ${title}.`
          : withdrawn
            ? `You withdrew your application for ${title}.`
            : restored
              ? `Your application for ${title} is pending again.`
              : `${ownerName} declined your application for ${title}.`,
        linkUrl: accepted && app.deal_id ? `/deals/${app.deal_id}?role=talent` : '/deals?role=talent&tab=outgoing',
        metadata: { application_id: app.application_id, hat_id: app.hat_id, status, actor },
      }),
      notifyUser({
        userId: app.owner_id,
        type: `application_${status}`,
        title: notificationTitle,
        body: accepted
          ? `You accepted ${applicantName}'s application for ${title}.`
          : withdrawn
            ? `${applicantName} withdrew their application for ${title}.`
            : restored
              ? `${applicantName}'s application for ${title} is pending again.`
              : `You declined ${applicantName}'s application for ${title}.`,
        linkUrl: accepted && app.deal_id ? `/deals/${app.deal_id}?role=client` : '/deals?role=client&tab=incoming',
        metadata: { application_id: app.application_id, hat_id: app.hat_id, status, actor },
      }),
    ])
    emitMyDealsEvent([app.owner_id, app.applicant_id], `application_${status}`)
    return true
  } catch (error) {
    console.error('application status notification failed:', error)
    return null
  }
}

export async function createApplicationRequest(applicantId, hatId, message, proposal = {}) {
  requireBookingId(hatId)
  const client = await getClient()
  let application
  let escrow = null
  let alreadyApplied = false
  let notificationApp = null
  try {
    await client.query('BEGIN')
    const { rows: hats } = await client.query(
      `SELECT * FROM hats WHERE id = $1 FOR UPDATE`,
      [hatId],
    )
    const hat = hats[0]
    if (!hat) throw bookingError(404, 'Hat not found.')
    if (!hat.active || hat.role !== 'client') throw bookingError(400, 'Only active Client Hats can receive applications.')
    if (hat.user_id === applicantId) throw bookingError(400, "You can't apply to your own Hat.")
    const { rows: linksTable } = await client.query("SELECT to_regclass('associate_links') AS present")
    if (linksTable[0]?.present) {
      const { rows: blockedRows } = await client.query(
        `SELECT 1 FROM associate_links
         WHERE member_low = LEAST($1::uuid, $2::uuid)
           AND member_high = GREATEST($1::uuid, $2::uuid)
           AND status = 'blocked'
         LIMIT 1`,
        [hat.user_id, applicantId],
      )
      if (blockedRows.length) {
        throw bookingError(403, 'New applications are blocked between these subscribers.')
      }
    }
    const isNegotiable = hat.price_type === 'range' || Boolean(hat.price_negotiable)
    const hasInitialProposal = proposal?.proposedAmount != null && proposal.proposedAmount !== ''
    if (!isNegotiable && hasInitialProposal) {
      throw bookingError(409, 'This Hat has a fixed, non-negotiable price.')
    }

    const { rows: existingApps } = await client.query(
      `SELECT * FROM applications WHERE hat_id = $1 AND applicant_id = $2 FOR UPDATE`,
      [hatId, applicantId],
    )
    const existing = existingApps[0]
    if (existing && ['pending','accepted'].includes(existing.status)) {
      application = existing
      alreadyApplied = true
    } else if (existing) {
      const { rows } = await client.query(
        `UPDATE applications SET status = 'pending', message = COALESCE($1, message),
         created_at = NOW(), updated_at = NOW() WHERE id = $2 RETURNING *`,
        [message || null, existing.id],
      )
      application = rows[0]
    } else {
      const { rows } = await client.query(
        `INSERT INTO applications (hat_id, applicant_id, message) VALUES ($1,$2,$3) RETURNING *`,
        [hatId, applicantId, message || null],
      )
      application = rows[0]
    }

    if (!alreadyApplied && isNegotiable) {
      const baseAmount = Number(hat.price_type === 'range' ? hat.price_min : hat.rate)
      if (!Number.isInteger(baseAmount) || baseAmount <= 0) {
        throw bookingError(400, 'This Hat has no price set yet.')
      }
      const proposedAmount = hasInitialProposal ? assertOfferWithinRange(hat, Number(proposal.proposedAmount)) : null
      const payUnit = hat.rate_unit === 'custom' ? hat.rate_unit_custom : hat.rate_unit
      const { rows: existingDeals } = await client.query(
        `SELECT * FROM escrows WHERE application_id = $1 FOR UPDATE`,
        [application.id],
      )
      escrow = existingDeals[0]
      if (escrow) {
        await client.query(
          `UPDATE booking_messages SET offer_status = 'superseded', updated_at = NOW()
           WHERE escrow_id = $1 AND offer_status = 'pending'`,
          [escrow.id],
        )
        const { rows } = await client.query(
          `UPDATE escrows SET status = 'not_funded', contacts_unlocked = false, amount = $2,
           currency = $3, pay_unit = $4, agreed_at = NULL, checkout_locked_at = NULL,
           checkout_reference = NULL, payment_reference = NULL, funded_at = NULL, released_at = NULL,
           messages_updated_at = NOW() WHERE id = $1 RETURNING *`,
          [escrow.id, baseAmount, hat.currency || 'NGN', payUnit || null],
        )
        escrow = rows[0]
      } else {
        const { rows } = await client.query(
          `INSERT INTO escrows
             (hat_id, client_id, talent_id, amount, application_id, request_kind, currency, pay_unit, contacts_unlocked)
           VALUES ($1,$2,$3,$4,$5,'application',$6,$7,false) RETURNING *`,
          [hatId, hat.user_id, applicantId, baseAmount, application.id, hat.currency || 'NGN', payUnit || null],
        )
        escrow = rows[0]
      }
      if (hasInitialProposal) {
        const proposalText = messageText(typeof proposal.proposalMessage === 'string' ? proposal.proposalMessage : '', escrow, false)
        await client.query(
          `INSERT INTO booking_messages
             (escrow_id, sender_id, recipient_id, kind, body, amount, currency, pay_unit, offer_status, client_token)
           VALUES ($1,$2,$3,'offer',$4,$5,$6,$7,'pending',$8)`,
          [escrow.id, applicantId, hat.user_id, proposalText, proposedAmount, hat.currency || 'NGN', payUnit || null, randomUUID()],
        )
      }
    }

    if (!alreadyApplied) {
      await upsertDealReadState(client.query.bind(client), applicantId, 'application', application.id)
      if (escrow) await upsertDealReadState(client.query.bind(client), applicantId, 'escrow', escrow.id)
      notificationApp = await writeApplicationCreatedNotifications(client, application.id)
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }

  if (notificationApp) {
    await dispatchStoredNotifications(notificationApp.pushNotifications)
    emitMyDealsEvent([notificationApp.owner_id, notificationApp.applicant_id], 'application_created')
  }

  return { application, alreadyApplied, escrow }
}

export async function respondApplicationDeal(ownerId, hatId, applicationId, status) {
  requireBookingId(hatId)
  requireBookingId(applicationId)
  if (!['accepted', 'rejected', 'pending'].includes(status)) {
    throw bookingError(400, 'Choose a valid application response.')
  }

  const client = await getClient()
  let application
  let escrow = null
  let changed = false
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT a.*, h.user_id AS owner_id, h.role AS hat_role, h.hat_title,
              h.price_type, h.price_negotiable, h.rate, h.rate_unit, h.rate_unit_custom, h.price_min, h.price_max, h.currency
       FROM applications a
       JOIN hats h ON h.id = a.hat_id
       WHERE a.id = $1 AND h.id = $2
       FOR UPDATE OF a, h`,
      [applicationId, hatId],
    )
    const current = rows[0]
    if (!current) throw bookingError(404, 'Application not found.')
    if (current.owner_id !== ownerId) {
      throw bookingError(403, 'Only the Hat owner can respond to this application.')
    }
    if (current.hat_role !== 'client') {
      throw bookingError(409, 'Only Client Hat applications can be accepted.')
    }

    if (status === 'accepted') {
      if (current.status === 'accepted') {
        application = current
      } else {
        if (current.status !== 'pending') {
          throw bookingError(409, 'Only a pending application can be accepted.')
        }
        const existing = await client.query(
          `SELECT * FROM escrows WHERE application_id = $1 FOR UPDATE`,
          [applicationId],
        )
        escrow = existing.rows[0] || null
        const amount = Number(escrow?.agreed_at ? escrow.amount : (current.price_type === 'range' ? current.price_min : current.rate))
        if (!Number.isInteger(amount) || amount <= 0) {
          throw bookingError(409, 'This Hat needs a valid price before accepting an application.')
        }

        if (current.price_type === 'range' || current.price_negotiable) {
          if (!escrow) throw bookingError(409, 'Start negotiation before accepting this Range application.')
          const { rows: pending } = await client.query(
            `SELECT id FROM booking_messages WHERE escrow_id = $1 AND offer_status = 'pending'`,
            [escrow.id],
          )
          if (pending[0] || !escrow.agreed_at) {
            throw bookingError(409, 'Agree the Range price before accepting this application.')
          }
        }

        if (escrow) {
          if (escrow.status !== 'not_funded') throw bookingError(409, 'This deal is no longer awaiting acceptance.')
          if (!escrow.contacts_unlocked) {
            const unlocked = await client.query(
              `UPDATE escrows SET contacts_unlocked = true WHERE id = $1 RETURNING *`,
              [escrow.id],
            )
            escrow = unlocked.rows[0]
          }
        } else {
          const payUnit = current.rate_unit === 'custom' ? current.rate_unit_custom : current.rate_unit
          const created = await client.query(
            `INSERT INTO escrows
               (hat_id, client_id, talent_id, amount, contacts_unlocked, application_id, request_kind, currency, pay_unit, agreed_at)
             VALUES ($1,$2,$3,$4,true,$5,'application',$6,$7,NOW()) RETURNING *`,
            [hatId, ownerId, current.applicant_id, amount, applicationId, current.currency || 'NGN', payUnit || null],
          )
          escrow = created.rows[0]
        }

        const updated = await client.query(
          `UPDATE applications SET status = 'accepted', updated_at = NOW() WHERE id = $1 RETURNING *`,
          [applicationId],
        )
        application = updated.rows[0]
        changed = true
      }
    } else if (status === 'rejected') {
      if (current.status !== 'pending') {
        throw bookingError(409, 'Only a pending application can be rejected.')
      }
      const updated = await client.query(
        `UPDATE applications SET status = 'rejected', updated_at = NOW() WHERE id = $1 RETURNING *`,
        [applicationId],
      )
      application = updated.rows[0]
      await client.query(
        `UPDATE escrows SET status = 'cancelled', contacts_unlocked = false
         WHERE application_id = $1 AND status = 'not_funded' AND contacts_unlocked = false`,
        [applicationId],
      )
      changed = true
    } else {
      if (current.status === 'pending') {
        application = current
      } else if (current.status === 'rejected') {
        const updated = await client.query(
          `UPDATE applications SET status = 'pending', updated_at = NOW() WHERE id = $1 RETURNING *`,
          [applicationId],
        )
        application = updated.rows[0]
        await client.query(
          `UPDATE escrows SET status = 'not_funded', contacts_unlocked = false
           WHERE application_id = $1 AND status = 'cancelled'`,
          [applicationId],
        )
        changed = true
      } else {
        throw bookingError(409, 'Only a rejected application can be restored.')
      }
    }

    if (changed) {
      await upsertDealReadState(client.query.bind(client), ownerId, 'application', applicationId)
      if (escrow) await upsertDealReadState(client.query.bind(client), ownerId, 'escrow', escrow.id)
    }

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }

  if (changed) await notifyApplicationState(applicationId, status, 'owner')
  return { application, escrow }
}
