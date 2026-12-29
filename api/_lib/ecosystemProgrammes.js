// Stage 2: Engagement Programmes (3 ownership models, 3 statuses, pricing & change history),
// One Central Global Programmes & Events Calendar, ODP & Paid Matching Services.
import { query, getClient } from './db.js'
import { assertEcosystemReady, isUserAdmin, hasOrganiserPermission } from './ecosystemEoms.js'
import {
  CALENDAR_LISTING_KEYS,
  DELIVERY_MODE_KEYS,
  ENGAGEMENT_TYPE_KEYS,
  GEOGRAPHIC_SCOPE_KEYS,
  INITIATION_CHANNEL_KEYS,
  INVOLVEMENT_LEVEL_KEYS,
  PROGRAMME_OWNERSHIP_KEYS,
  PROGRAMME_STATUS_KEYS,
} from '../../shared/ecosystem.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const cleanText = (v, max = 500) => String(v || '').trim().slice(0, max)
const ACCESS_CLASSIFICATIONS = new Set(['public', 'restricted', 'private'])
const toIsoOrNull = (v) => {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

let calendarExtPromise = null
export async function ensureCalendarExtensions() {
  if (calendarExtPromise) return calendarExtPromise
  calendarExtPromise = (async () => {
    try {
      const { rows } = await query("SELECT to_regclass('global_calendar_events') IS NOT NULL AS ok")
      if (!rows[0]?.ok) return false
      await query(`ALTER TABLE global_calendar_events ADD COLUMN IF NOT EXISTS access_classification TEXT NOT NULL DEFAULT 'public'`).catch(() => {})
      await query(`ALTER TABLE global_calendar_events ADD COLUMN IF NOT EXISTS owner_user_id UUID`).catch(() => {})
      await query(`ALTER TABLE global_calendar_events ADD COLUMN IF NOT EXISTS allowed_user_ids TEXT[] NOT NULL DEFAULT ARRAY[]::text[]`).catch(() => {})
      await query(`ALTER TABLE global_calendar_events ADD COLUMN IF NOT EXISTS eoms_opportunity_id UUID`).catch(() => {})
      await query(`ALTER TABLE global_calendar_events ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'approved'`).catch(() => {})
      await query(`ALTER TABLE global_calendar_events ADD COLUMN IF NOT EXISTS reminder_minutes INT`).catch(() => {})
      return true
    } catch {
      calendarExtPromise = null
      return false
    }
  })()
  return calendarExtPromise
}

export async function syncOpportunityToCalendar(opp, actorId) {
  if (!opp?.id) return false
  try {
    const ready = await ensureCalendarExtensions()
    if (!ready) return false
    const access = opp.visibility === 'invitation_only' ? 'private' : opp.visibility === 'restricted' ? 'restricted' : 'public'
    const calStatus = opp.status === 'published' ? 'open' : opp.status === 'applications_closed' ? 'closed' : opp.status
    const { rows: existing } = await query(
      `SELECT id FROM global_calendar_events WHERE eoms_opportunity_id = $1 LIMIT 1`,
      [opp.id],
    )
    const allowedUsers = Array.isArray(opp.restricted_group_ids) ? opp.restricted_group_ids.map(String) : []
    if (existing.length) {
      await query(
        `UPDATE global_calendar_events
         SET title = $2, description = $3, registration_status = $4, access_classification = $5,
             application_deadline = $6, allowed_user_ids = $7::text[], updated_at = NOW()
         WHERE id = $1`,
        [existing[0].id, opp.title, opp.description || '', calStatus, access, opp.closes_at || null, allowedUsers],
      )
    } else if (opp.status !== 'draft') {
      await query(
        `INSERT INTO global_calendar_events (
          listing_type, title, description, category, engagement_type, niche, organiser_name,
          geographic_scope, country, location_label, delivery_mode, time_zone,
          registration_status, registration_opens_at, application_deadline, starts_at,
          access_classification, owner_user_id, allowed_user_ids, eoms_opportunity_id, moderation_status, created_by
        ) VALUES ($1,$2,$3,'opportunity',$4,$5,$6,$7,$8,$9,$10,'Africa/Lagos',$11,$12,$13,$14,$15,$16,$17::text[],$18,'approved',$19)`,
        [
          opp.initiation_channel === 'chombutar' ? 'chombutar_owned' : opp.initiation_channel === 'hybrid' ? 'jointly_organised' : 'partner_led',
          opp.title,
          opp.description || '',
          opp.engagement_type || null,
          Array.isArray(opp.required_niches) ? opp.required_niches[0] || null : null,
          'ChombuTar EOMS',
          opp.geographic_scope || 'national',
          opp.country || null,
          opp.location_label || null,
          opp.delivery_mode || 'hybrid',
          calStatus,
          opp.opens_at || opp.published_at || null,
          opp.closes_at || null,
          opp.opens_at || opp.published_at || new Date().toISOString(),
          access,
          opp.initiator_id || actorId || null,
          allowedUsers,
          opp.id,
          actorId || opp.initiator_id || null,
        ],
      )
    }
    return true
  } catch (err) {
    console.error('syncOpportunityToCalendar failed:', err?.message || err)
    return false
  }
}

export async function listProgrammes(filters = {}) {
  await assertEcosystemReady()
  const clauses = []
  const params = []
  if (filters.ownership_model && PROGRAMME_OWNERSHIP_KEYS.has(filters.ownership_model)) {
    params.push(filters.ownership_model)
    clauses.push(`p.ownership_model = $${params.length}`)
  }
  if (filters.status && (PROGRAMME_STATUS_KEYS.has(filters.status) || ['cancelled', 'completed'].includes(filters.status))) {
    params.push(filters.status)
    clauses.push(`p.status = $${params.length}`)
  }
  if (filters.geographic_scope && GEOGRAPHIC_SCOPE_KEYS.has(filters.geographic_scope)) {
    params.push(filters.geographic_scope)
    clauses.push(`p.geographic_scope = $${params.length}`)
  }
  if (filters.delivery_mode && DELIVERY_MODE_KEYS.has(filters.delivery_mode)) {
    params.push(filters.delivery_mode)
    clauses.push(`p.delivery_mode = $${params.length}`)
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const { rows } = await query(
    `SELECT p.*, o.organisation_name AS organiser_name,
            (SELECT COUNT(*)::int FROM programme_change_history h WHERE h.programme_id = p.id) AS changes_count
     FROM engagement_programmes p
     LEFT JOIN external_organiser_accounts o ON o.id = p.organiser_account_id
     ${where}
     ORDER BY COALESCE(p.starts_at, p.created_at) DESC
     LIMIT 80`,
    params,
  )
  return { programmes: rows }
}

export async function createProgramme(userId, body) {
  await assertEcosystemReady()
  const title = cleanText(body?.title, 160)
  if (title.length < 3) throw bad(400, 'Enter a programme title.')

  const ownership = PROGRAMME_OWNERSHIP_KEYS.has(body?.ownership_model) ? body.ownership_model : 'chombutar_owned'
  const admin = await isUserAdmin({ query }, userId)
  const orgId = UUID.test(String(body?.organiser_account_id || '')) ? body.organiser_account_id : null

  if ((ownership === 'chombutar_owned' || ownership === 'jointly_organised') && !admin) {
    throw bad(403, 'Only authorised ChombuTar administrators can create ChombuTar-owned or jointly organised programmes.')
  }
  if (ownership === 'partner_led' && !admin) {
    if (!orgId) throw bad(403, 'An approved External Organiser account is required for partner-led programmes.')
    const { rows: orgRows } = await query(
      `SELECT id, status FROM external_organiser_accounts WHERE id = $1 AND owner_user_id = $2`,
      [orgId, userId],
    )
    if (!orgRows[0] || orgRows[0].status !== 'active') {
      throw bad(403, 'Your External Organiser account must be active to publish programmes.')
    }
  }

  const status = PROGRAMME_STATUS_KEYS.has(body?.status) ? body.status : 'proposed'
  const channel = INITIATION_CHANNEL_KEYS.has(body?.initiation_channel)
    ? body.initiation_channel
    : ownership === 'chombutar_owned' ? 'chombutar' : ownership === 'jointly_organised' ? 'hybrid' : 'subscriber_client'
  const involvement = INVOLVEMENT_LEVEL_KEYS.has(body?.involvement_level) ? body.involvement_level : null
  const geoScope = GEOGRAPHIC_SCOPE_KEYS.has(body?.geographic_scope) ? body.geographic_scope : 'national'
  const deliveryMode = DELIVERY_MODE_KEYS.has(body?.delivery_mode) ? body.delivery_mode : 'virtual'
  const engagementType = ENGAGEMENT_TYPE_KEYS.includes(body?.engagement_type) ? body.engagement_type : 'post_challenge'
  const isPaid = body?.is_paid === true
  const feeKobo = isPaid ? Math.max(0, Math.round(Number(body?.fee_amount_kobo || 0))) : 0
  const pricingDisclosure = cleanText(body?.pricing_disclosure, 600)
  if (isPaid && !pricingDisclosure) {
    throw bad(400, 'Disclose pricing terms clearly before publishing a paid programme.')
  }

  const client = await getClient()
  let prog
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `INSERT INTO engagement_programmes (
        title, description, engagement_type, ownership_model, initiation_channel, involvement_level,
        status, organiser_account_id, lead_user_id, partner_parties, branding_arrangements, recognition_responsibilities,
        is_paid, fee_amount_kobo, fee_currency, pricing_disclosure, funding_sources, capacity_limit,
        geographic_scope, country, region_state, city, delivery_mode, time_zone,
        registration_opens_at, application_deadline, screening_starts_at, audition_at, selection_starts_at,
        preparation_starts_at, starts_at, ends_at, award_date, is_recurring, recurrence_rule
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,
        $13,$14,$15,$16,$17::jsonb,$18,$19,$20,$21,$22,$23,$24,
        $25,$26,$27,$28,$29,$30,$31,$32,$33,$34,$35::jsonb
      ) RETURNING *`,
      [
        title, cleanText(body?.description, 3000), engagementType, ownership, channel, involvement,
        status, orgId, userId,
        JSON.stringify(Array.isArray(body?.partner_parties) ? body.partner_parties : []),
        JSON.stringify(body?.branding_arrangements || {}),
        JSON.stringify(body?.recognition_responsibilities || {}),
        isPaid, feeKobo, cleanText(body?.fee_currency, 8) || 'NGN', pricingDisclosure,
        JSON.stringify(Array.isArray(body?.funding_sources) ? body.funding_sources : []),
        body?.capacity_limit ? Math.max(1, Number(body.capacity_limit)) : null,
        geoScope, cleanText(body?.country, 80) || null, cleanText(body?.region_state, 80) || null, cleanText(body?.city, 80) || null,
        deliveryMode, cleanText(body?.time_zone, 64) || 'Africa/Lagos',
        toIsoOrNull(body?.registration_opens_at), toIsoOrNull(body?.application_deadline),
        toIsoOrNull(body?.screening_starts_at), toIsoOrNull(body?.audition_at),
        toIsoOrNull(body?.selection_starts_at), toIsoOrNull(body?.preparation_starts_at),
        toIsoOrNull(body?.starts_at), toIsoOrNull(body?.ends_at), toIsoOrNull(body?.award_date),
        body?.is_recurring === true, body?.recurrence_rule ? JSON.stringify(body.recurrence_rule) : null,
      ],
    )
    prog = rows[0]

    // Auto-sync into the single central Global Programmes & Events Calendar (Part II §8)
    const calStatus = status === 'open_for_registration' ? 'open' : status
    await client.query(
      `INSERT INTO global_calendar_events (
        programme_id, listing_type, title, description, category, engagement_type, niche,
        organiser_name, geographic_scope, country, location_label, delivery_mode, time_zone,
        registration_status, registration_opens_at, application_deadline, starts_at, ends_at,
        award_date, capacity_limit, is_recurring, recurrence_rule, created_by
      ) VALUES ($1,$2,$3,$4,'programme',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22)`,
      [
        prog.id, ownership, prog.title, prog.description, prog.engagement_type,
        cleanText(body?.niche, 80) || null, cleanText(body?.organiser_name, 120) || (ownership === 'chombutar_owned' ? 'ChombuTar' : 'Partner Organiser'),
        geoScope, prog.country, [prog.city, prog.region_state, prog.country].filter(Boolean).join(', ') || null,
        deliveryMode, prog.time_zone, calStatus,
        prog.registration_opens_at, prog.application_deadline, prog.starts_at, prog.ends_at,
        prog.award_date, prog.capacity_limit, prog.is_recurring, prog.recurrence_rule ? JSON.stringify(prog.recurrence_rule) : null, userId,
      ],
    )

    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  return { ok: true, programme: prog }
}

// Preserve original details & record cancellation/material change history (Part II §7.1)
export async function updateProgrammeWithHistory(userId, body) {
  await assertEcosystemReady()
  const progId = body?.programme_id
  if (!UUID.test(String(progId || ''))) throw bad(400, 'Invalid programme ID.')
  const reason = cleanText(body?.reason, 800)
  if (reason.length < 6) throw bad(400, 'Provide a reason for the programme update or cancellation.')

  const { rows: curRows } = await query('SELECT * FROM engagement_programmes WHERE id = $1', [progId])
  const cur = curRows[0]
  if (!cur) throw bad(404, 'Programme not found.')

  const admin = await isUserAdmin({ query }, userId)
  const canEdit = admin || cur.lead_user_id === userId || await hasOrganiserPermission({ query }, userId, progId, 'opportunity_publish')
  if (!canEdit) throw bad(403, 'Not authorised to modify this programme.')

  const nextStatus = ['proposed', 'open_for_registration', 'confirmed', 'cancelled', 'completed'].includes(body?.status)
    ? body.status : cur.status
  const changeType = nextStatus === 'cancelled'
    ? 'cancellation'
    : (['status_change', 'material_change', 'reschedule', 'pricing_update'].includes(body?.change_type) ? body.change_type : 'status_change')
  const refundStatus = nextStatus === 'cancelled' && cur.is_paid ? 'pending_review' : (body?.refund_status || 'not_applicable')

  const { rows } = await query(
    `UPDATE engagement_programmes
     SET status = $2, starts_at = COALESCE($3, starts_at), ends_at = COALESCE($4, ends_at), updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [progId, nextStatus, toIsoOrNull(body?.starts_at), toIsoOrNull(body?.ends_at)],
  )
  await query(
    `INSERT INTO programme_change_history (programme_id, change_type, previous_snapshot, new_snapshot, reason, refund_status, changed_by)
     VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7)`,
    [progId, changeType, JSON.stringify({ status: cur.status, starts_at: cur.starts_at, ends_at: cur.ends_at }),
     JSON.stringify({ status: nextStatus, starts_at: rows[0].starts_at, ends_at: rows[0].ends_at }), reason, refundStatus, userId],
  )
  const calStatus = nextStatus === 'open_for_registration' ? 'open' : nextStatus
  await query(
    `UPDATE global_calendar_events SET registration_status=$2, starts_at=COALESCE($3,starts_at), ends_at=COALESCE($4,ends_at), updated_at=NOW()
     WHERE programme_id=$1`,
    [progId, calStatus, toIsoOrNull(body?.starts_at), toIsoOrNull(body?.ends_at)],
  )

  return { ok: true, programme: rows[0] }
}

// Single central Global Programmes & Events Calendar (Part II §8 — 9 filter dimensions + access classifications)
export async function listGlobalCalendarEvents(filters = {}, viewerId = null) {
  await assertEcosystemReady()
  await ensureCalendarExtensions()
  const admin = viewerId && UUID.test(String(viewerId)) ? await isUserAdmin({ query }, viewerId) : false
  const clauses = []
  const params = []

  // Strict server-side access classification enforcement: Public / Restricted / Private
  if (!admin) {
    clauses.push(`COALESCE(moderation_status, 'approved') = 'approved'`)
    if (viewerId && UUID.test(String(viewerId))) {
      params.push(viewerId)
      const uIdx = params.length
      clauses.push(`(
        COALESCE(access_classification, 'public') = 'public'
        OR owner_user_id = $${uIdx}
        OR created_by = $${uIdx}
        OR (COALESCE(access_classification, 'public') = 'restricted' AND $${uIdx}::text = ANY(COALESCE(allowed_user_ids, ARRAY[]::text[])))
      )`)
    } else {
      clauses.push(`COALESCE(access_classification, 'public') = 'public'`)
    }
  }

  if (filters.access_classification && ACCESS_CLASSIFICATIONS.has(filters.access_classification)) {
    params.push(filters.access_classification)
    clauses.push(`COALESCE(access_classification, 'public') = $${params.length}`)
  }
  if (filters.geographic_scope && GEOGRAPHIC_SCOPE_KEYS.has(filters.geographic_scope)) {
    params.push(filters.geographic_scope)
    clauses.push(`geographic_scope = $${params.length}`)
  }
  if (filters.country) {
    params.push(`%${String(filters.country).trim().toLowerCase()}%`)
    clauses.push(`(LOWER(COALESCE(country,'')) LIKE $${params.length} OR LOWER(COALESCE(location_label,'')) LIKE $${params.length})`)
  }
  if (filters.niche) {
    params.push(`%${String(filters.niche).trim().toLowerCase()}%`)
    clauses.push(`LOWER(COALESCE(niche,'')) LIKE $${params.length}`)
  }
  if (filters.engagement_type && ENGAGEMENT_TYPE_KEYS.includes(filters.engagement_type)) {
    params.push(filters.engagement_type)
    clauses.push(`engagement_type = $${params.length}`)
  }
  if (filters.category) {
    params.push(String(filters.category).trim().toLowerCase())
    clauses.push(`LOWER(category) = $${params.length}`)
  }
  if (filters.delivery_mode && DELIVERY_MODE_KEYS.has(filters.delivery_mode)) {
    params.push(filters.delivery_mode)
    clauses.push(`delivery_mode = $${params.length}`)
  }
  if (filters.organiser) {
    params.push(`%${String(filters.organiser).trim().toLowerCase()}%`)
    clauses.push(`LOWER(organiser_name) LIKE $${params.length}`)
  }
  if (filters.registration_status) {
    params.push(String(filters.registration_status).trim().toLowerCase())
    clauses.push(`registration_status = $${params.length}`)
  }
  if (filters.listing_type && CALENDAR_LISTING_KEYS.has(filters.listing_type)) {
    params.push(filters.listing_type)
    clauses.push(`listing_type = $${params.length}`)
  }
  if (filters.from_date && toIsoOrNull(filters.from_date)) {
    params.push(toIsoOrNull(filters.from_date))
    clauses.push(`COALESCE(starts_at, created_at) >= $${params.length}`)
  }
  if (filters.to_date && toIsoOrNull(filters.to_date)) {
    params.push(toIsoOrNull(filters.to_date))
    clauses.push(`COALESCE(starts_at, created_at) <= $${params.length}`)
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  const { rows } = await query(
    `SELECT * FROM global_calendar_events ${where} ORDER BY COALESCE(starts_at, application_deadline, created_at) ASC LIMIT 120`,
    params,
  )
  return {
    events: rows.map((e) => ({
      ...e,
      access_classification: e.access_classification || 'public',
      external_disclaimer: e.listing_type === 'external_listing'
        ? 'Listed for discovery only. ChombuTar does not organise, endorse or warrant this external event.'
        : null,
    })),
  }
}

export async function createPersonalCalendarEntry(userId, body) {
  await assertEcosystemReady()
  await ensureCalendarExtensions()
  const title = cleanText(body?.title, 160)
  if (title.length < 3) throw bad(400, 'Enter an entry title.')
  const admin = await isUserAdmin({ query }, userId)
  const requestedAccess = ACCESS_CLASSIFICATIONS.has(body?.access_classification) ? body.access_classification : 'private'
  // Non-admins creating personal entries default to private/restricted; public listings stay moderated unless admin.
  const moderationStatus = requestedAccess === 'public' && !admin ? 'pending' : 'approved'
  const allowedIds = Array.isArray(body?.allowed_user_ids)
    ? body.allowed_user_ids.map((x) => String(x || '').trim()).filter((x) => UUID.test(x)).slice(0, 50)
    : []
  const reminderMinutes = body?.reminder_minutes != null && Number.isFinite(Number(body.reminder_minutes))
    ? Math.max(5, Math.min(10080, Number(body.reminder_minutes)))
    : null
  const geoScope = GEOGRAPHIC_SCOPE_KEYS.has(body?.geographic_scope) ? body.geographic_scope : 'global_online'
  const deliveryMode = DELIVERY_MODE_KEYS.has(body?.delivery_mode) ? body.delivery_mode : 'virtual'

  const { rows } = await query(
    `INSERT INTO global_calendar_events (
      listing_type, title, description, category, engagement_type, niche, organiser_name,
      geographic_scope, country, location_label, delivery_mode, time_zone,
      registration_status, starts_at, ends_at, access_classification, owner_user_id,
      allowed_user_ids, moderation_status, reminder_minutes, created_by
    ) VALUES ($1,$2,$3,'personal',$4,$5,$6,$7,$8,$9,$10,$11,'confirmed',$12,$13,$14,$15,$16::text[],$17,$18,$15)
    RETURNING *`,
    [
      'external_listing',
      title,
      cleanText(body?.description, 1500),
      ENGAGEMENT_TYPE_KEYS.includes(body?.engagement_type) ? body.engagement_type : null,
      cleanText(body?.niche, 80) || null,
      cleanText(body?.organiser_name, 120) || 'Personal Entry',
      geoScope,
      cleanText(body?.country, 80) || null,
      cleanText(body?.location_label, 120) || null,
      deliveryMode,
      cleanText(body?.time_zone, 64) || 'Africa/Lagos',
      toIsoOrNull(body?.starts_at) || new Date().toISOString(),
      toIsoOrNull(body?.ends_at),
      requestedAccess,
      userId,
      allowedIds,
      moderationStatus,
      reminderMinutes,
    ],
  )
  return { ok: true, event: rows[0] }
}

export async function adminModerateCalendarEvent(adminId, body) {
  await assertEcosystemReady()
  await ensureCalendarExtensions()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const eventId = String(body?.event_id || '').trim()
  if (!UUID.test(eventId)) throw bad(400, 'Invalid calendar event ID.')
  const status = ['approved', 'hidden', 'flagged', 'pending'].includes(body?.moderation_status)
    ? body.moderation_status
    : 'approved'
  const { rows } = await query(
    `UPDATE global_calendar_events SET moderation_status = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [eventId, status],
  )
  if (!rows[0]) throw bad(404, 'Calendar event not found.')
  return { ok: true, event: rows[0] }
}

export async function addExternalCalendarEvent(userId, body) {
  await assertEcosystemReady()
  const title = cleanText(body?.title, 160)
  if (title.length < 3) throw bad(400, 'Enter an event title.')
  const admin = await isUserAdmin({ query }, userId)
  const listingType = admin && CALENDAR_LISTING_KEYS.has(body?.listing_type) ? body.listing_type : 'external_listing'
  const geoScope = GEOGRAPHIC_SCOPE_KEYS.has(body?.geographic_scope) ? body.geographic_scope : 'global_online'
  const deliveryMode = DELIVERY_MODE_KEYS.has(body?.delivery_mode) ? body.delivery_mode : 'virtual'
  const { rows } = await query(
    `INSERT INTO global_calendar_events (
      listing_type, title, description, category, engagement_type, niche, organiser_name,
      geographic_scope, country, location_label, delivery_mode, time_zone,
      registration_status, registration_opens_at, application_deadline, starts_at, ends_at,
      award_date, capacity_limit, external_url, created_by
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
    [
      listingType, title, cleanText(body?.description, 2000), cleanText(body?.category, 60) || 'event',
      ENGAGEMENT_TYPE_KEYS.includes(body?.engagement_type) ? body.engagement_type : null,
      cleanText(body?.niche, 80) || null, cleanText(body?.organiser_name, 120) || 'External Organiser',
      geoScope, cleanText(body?.country, 80) || null, cleanText(body?.location_label, 120) || null,
      deliveryMode, cleanText(body?.time_zone, 64) || 'Africa/Lagos',
      ['proposed', 'open', 'closed', 'confirmed'].includes(body?.registration_status) ? body.registration_status : 'open',
      toIsoOrNull(body?.registration_opens_at), toIsoOrNull(body?.application_deadline),
      toIsoOrNull(body?.starts_at), toIsoOrNull(body?.ends_at), toIsoOrNull(body?.award_date),
      body?.capacity_limit ? Math.max(1, Number(body.capacity_limit)) : null,
      cleanText(body?.external_url, 300) || null, userId,
    ],
  )
  return { ok: true, event: rows[0] }
}

// Part I §4–5 — ODP & Paid Active Matching Services (transparent fee disclosure; pricing configurable)
export async function createOdpInitiative(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const title = cleanText(body?.title, 160)
  const partner = cleanText(body?.partner_organisation, 160)
  if (title.length < 3 || partner.length < 2) throw bad(400, 'Enter an initiative title and partner organisation.')
  const validTypes = new Set(['corporate_sourcing', 'sponsorship', 'strategic_partnership', 'sponsored_programme', 'institutional_contract', 'niche_opportunity'])
  const { rows } = await query(
    `INSERT INTO odp_initiatives (
      title, partner_organisation, initiative_type, status, scope_summary,
      fee_model, fee_amount_kobo, fee_disclosed, paying_party, owner_admin_id
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [
      title, partner, validTypes.has(body?.initiative_type) ? body.initiative_type : 'niche_opportunity',
      'prospect', cleanText(body?.scope_summary, 2000),
      cleanText(body?.fee_model, 120) || null,
      body?.fee_amount_kobo != null ? Math.max(0, Number(body.fee_amount_kobo)) : null,
      body?.fee_disclosed === true, cleanText(body?.paying_party, 120) || null, adminId,
    ],
  )
  return { ok: true, initiative: rows[0] }
}

export async function listOdpInitiatives(adminId) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const { rows } = await query(`SELECT * FROM odp_initiatives ORDER BY updated_at DESC LIMIT 100`)
  return { initiatives: rows }
}

export async function createPaidMatchingRequest(userId, body) {
  await assertEcosystemReady()
  const brief = cleanText(body?.brief, 2000)
  if (brief.length < 12) throw bad(400, 'Describe your talent-sourcing brief (min 12 characters).')
  if (body?.disclaimer_accepted !== true) {
    throw bad(400, 'Confirm that active matching identifies suitability and does not guarantee future performance.')
  }
  const levels = new Set(['advanced_automated', 'curated_shortlist', 'human_assisted_sourcing', 'institutional_custom'])
  const { rows } = await query(
    `INSERT INTO paid_matching_requests (requester_id, service_level, engagement_type, brief, disclaimer_accepted)
     VALUES ($1,$2,$3,$4,TRUE) RETURNING *`,
    [userId, levels.has(body?.service_level) ? body.service_level : 'curated_shortlist',
     ENGAGEMENT_TYPE_KEYS.includes(body?.engagement_type) ? body.engagement_type : 'paid_booking', brief],
  )
  return { ok: true, request: rows[0] }
}

export async function listPaidMatchingRequests(actorId) {
  await assertEcosystemReady()
  const admin = await isUserAdmin({ query }, actorId)
  const { rows } = await query(
    `SELECT r.*, u.username AS requester_username
     FROM paid_matching_requests r JOIN users u ON u.id = r.requester_id
     ${admin ? '' : 'WHERE r.requester_id = $1'}
     ORDER BY r.created_at DESC LIMIT 100`,
    admin ? [] : [actorId],
  )
  return { requests: rows }
}
