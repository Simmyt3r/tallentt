// Stage 1: Core EOMS, Role-Based Initiation Matrix, 9 Separate Permission Domains,
// External Organiser Accounts, 4 Distinct Record Types & Linked Engagements.
import { query, getClient } from './db.js'
import { notifyUser } from './notifications.js'
import {
  ENGAGEMENT_TYPE_KEYS,
  ENGAGEMENT_WORKFLOWS,
  INITIATION_CHANNEL_KEYS,
  INVOLVEMENT_LEVEL_KEYS,
  OPPORTUNITY_STATUS_KEYS,
  OPPORTUNITY_TRANSITIONS,
  OPPORTUNITY_VISIBILITY_KEYS,
  PARTICIPATION_STATUS_KEYS,
  PERMISSION_DOMAIN_KEYS,
  ROLE_INITIATION_MATRIX,
  VERIFIED_ROLE_TYPE_SET,
} from '../../shared/ecosystem.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })
const cleanText = (v, max = 500) => String(v || '').trim().slice(0, max)
const cleanArray = (v, max = 20) =>
  Array.isArray(v) ? [...new Set(v.map((x) => cleanText(x, 80)).filter(Boolean))].slice(0, max) : []

export async function ecosystemReady(db = { query }) {
  const { rows } = await db.query("SELECT to_regclass('eoms_opportunities') AS ready")
  return Boolean(rows[0]?.ready)
}

export async function assertEcosystemReady(db = { query }) {
  if (!(await ecosystemReady(db))) {
    throw bad(503, 'Apply the Consolidated Ecosystem migration in Admin first.')
  }
}

export async function isUserAdmin(db, userId) {
  if (!UUID.test(String(userId || ''))) return false
  const { rows } = await db.query('SELECT is_admin FROM users WHERE id = $1', [userId])
  return rows[0]?.is_admin === true
}

export async function getVerifiedRoles(db, userId) {
  const { rows } = await db.query(
    `SELECT role_type, status, evidence_note, verified_at
     FROM user_verified_roles WHERE user_id = $1 ORDER BY role_type`,
    [userId],
  )
  return rows
}

// Part V §17.4 — Enforce separate permission domains (publishing NEVER implies all 9)
export async function hasOrganiserPermission(db, userId, programmeId, domain) {
  if (!PERMISSION_DOMAIN_KEYS.has(domain)) return false
  if (await isUserAdmin(db, userId)) return true
  if (!programmeId || !UUID.test(String(programmeId))) return false
  const { rows } = await db.query(
    `SELECT 1
     FROM external_organiser_accounts o
     JOIN organiser_programme_permissions p ON p.organiser_account_id = o.id
     WHERE o.owner_user_id = $1
       AND o.status = 'active'
       AND p.programme_id = $2
       AND p.permission_domain = $3
       AND p.granted = TRUE
     LIMIT 1`,
    [userId, programmeId, domain],
  )
  return rows.length > 0
}

// Part V §17.3 — Check role-based initiation matrix (independent of Orbit Score or subscription!)
export async function assertCanInitiateOpportunity(db, userId, engagementType, requestedRole, organiserAccountId = null) {
  if (!ENGAGEMENT_TYPE_KEYS.includes(engagementType)) {
    throw bad(400, 'Select one of the 11 approved engagement types.')
  }
  const admin = await isUserAdmin(db, userId)
  if (admin && requestedRole === 'chombutar') return { role: 'chombutar', isAdmin: true }

  let effectiveRole = requestedRole === 'external_organiser' ? 'external_organiser' : requestedRole === 'client' ? 'client' : 'talent'
  if (effectiveRole === 'external_organiser') {
    if (!organiserAccountId || !UUID.test(String(organiserAccountId))) {
      throw bad(403, 'A valid External Organiser account is required.')
    }
    const { rows } = await db.query(
      `SELECT id, status FROM external_organiser_accounts WHERE id = $1 AND owner_user_id = $2`,
      [organiserAccountId, userId],
    )
    if (!rows[0] || rows[0].status !== 'active') {
      throw bad(403, 'External Organiser account is not active or does not belong to you.')
    }
  }
  const matrixRow = ROLE_INITIATION_MATRIX[engagementType]
  const rule = matrixRow?.[effectiveRole] || 'denied'
  if (rule === 'denied') {
    throw bad(403, `Role "${effectiveRole}" cannot initiate ${engagementType} opportunities.`)
  }
  if (rule === 'conditional' && !admin) {
    // Check verified role for conditional cells (never Orbit Score or subscription level)
    const roles = await getVerifiedRoles(db, userId)
    const hasVerified = roles.some((r) => r.status === 'verified' && (
      effectiveRole === 'external_organiser' ? r.role_type === 'organiser' :
      ['employer', 'business_owner', 'investor', 'organiser'].includes(r.role_type)
    ))
    if (!hasVerified) {
      return { role: effectiveRole, isAdmin: false, conditionalPendingVerification: true }
    }
  }
  return { role: effectiveRole, isAdmin: admin, conditionalPendingVerification: false }
}

// Part III §10.6 B — Automatically close expired published opportunities
export async function autoCloseExpiredOpportunities(db = { query }) {
  if (!(await ecosystemReady(db))) return 0
  const { rows } = await db.query(
    `UPDATE eoms_opportunities
     SET status = 'applications_closed', closed_at = NOW(), updated_at = NOW()
     WHERE status = 'published' AND closes_at IS NOT NULL AND closes_at <= NOW()
     RETURNING id, initiator_id, title`,
  )
  for (const opp of rows) {
    await db.query(
      `INSERT INTO eoms_change_logs (opportunity_id, action, is_material, new_state, reason)
       VALUES ($1, 'auto_close_deadline', TRUE, '{"status":"applications_closed"}'::jsonb, 'Application deadline expired')`,
      [opp.id],
    ).catch(() => {})
  }
  return rows.length
}

export async function listOpportunities(viewerId, filters = {}) {
  await assertEcosystemReady()
  await autoCloseExpiredOpportunities()

  const admin = viewerId ? await isUserAdmin({ query }, viewerId) : false
  const clauses = []
  const params = []

  // Enforce Visibility rules (Part III §10.3): Public / Restricted / Invitation-only
  if (!admin) {
    if (viewerId && UUID.test(String(viewerId))) {
      params.push(viewerId)
      const uIdx = params.length
      clauses.push(`(
        o.status != 'draft' OR o.initiator_id = $${uIdx}
      )`)
      clauses.push(`(
        o.visibility = 'public'
        OR o.initiator_id = $${uIdx}
        OR (o.visibility = 'restricted' AND (
          $${uIdx}::text = ANY(o.restricted_group_ids)
          OR EXISTS (SELECT 1 FROM eoms_participations p WHERE p.opportunity_id = o.id AND p.user_id = $${uIdx})
        ))
        OR (o.visibility = 'invitation_only' AND EXISTS (
          SELECT 1 FROM eoms_participations p WHERE p.opportunity_id = o.id AND p.user_id = $${uIdx}
        ))
      )`)
    } else {
      // Guest Mode: public non-draft opportunities only (Part V §17.2)
      clauses.push(`o.status IN ('published', 'applications_closed', 'active', 'completed')`)
      clauses.push(`o.visibility = 'public'`)
    }
  }

  if (filters.engagement_type && ENGAGEMENT_TYPE_KEYS.includes(filters.engagement_type)) {
    params.push(filters.engagement_type)
    clauses.push(`o.engagement_type = $${params.length}`)
  }
  if (filters.status && OPPORTUNITY_STATUS_KEYS.has(filters.status)) {
    params.push(filters.status)
    clauses.push(`o.status = $${params.length}`)
  }
  if (filters.visibility && OPPORTUNITY_VISIBILITY_KEYS.has(filters.visibility)) {
    params.push(filters.visibility)
    clauses.push(`o.visibility = $${params.length}`)
  }
  if (filters.channel && INITIATION_CHANNEL_KEYS.has(filters.channel)) {
    params.push(filters.channel)
    clauses.push(`o.initiation_channel = $${params.length}`)
  }
  if (filters.mine === '1' && viewerId) {
    params.push(viewerId)
    clauses.push(`o.initiator_id = $${params.length}`)
  }
  if (filters.niche) {
    params.push(String(filters.niche).trim().toLowerCase())
    clauses.push(`EXISTS (SELECT 1 FROM unnest(o.required_niches) n WHERE LOWER(n) LIKE '%' || $${params.length} || '%')`)
  }
  if (filters.q) {
    params.push(`%${String(filters.q).trim().toLowerCase()}%`)
    clauses.push(`(LOWER(o.title) LIKE $${params.length} OR LOWER(o.description) LIKE $${params.length})`)
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
  let myPartCol = 'NULL'
  if (viewerId && UUID.test(String(viewerId))) {
    params.push(viewerId)
    myPartCol = `(SELECT p.status FROM eoms_participations p WHERE p.opportunity_id = o.id AND p.user_id = $${params.length} LIMIT 1)`
  }
  const limit = Math.min(100, Math.max(1, Number(filters.limit) || 40))
  params.push(limit)

  const { rows } = await query(
    `SELECT o.*,
            u.username AS initiator_username,
            u.full_name AS initiator_name,
            u.avatar_url AS initiator_avatar,
            (SELECT COUNT(*)::int FROM eoms_participations p WHERE p.opportunity_id = o.id AND p.status IN ('applied','under_review','shortlisted','negotiation','selected')) AS applicants_count,
            ${myPartCol} AS my_participation_status
     FROM eoms_opportunities o
     JOIN users u ON u.id = o.initiator_id
     ${where}
     ORDER BY o.is_sponsored DESC, COALESCE(o.published_at, o.created_at) DESC
     LIMIT $${params.length}`,
    params,
  )
  return { opportunities: rows }
}

export async function getOpportunityDetail(viewerId, opportunityId) {
  await assertEcosystemReady()
  if (!UUID.test(String(opportunityId || ''))) throw bad(400, 'Invalid opportunity ID.')
  await autoCloseExpiredOpportunities()

  const { rows } = await query(
    `SELECT o.*, u.username AS initiator_username, u.full_name AS initiator_name, u.avatar_url AS initiator_avatar
     FROM eoms_opportunities o JOIN users u ON u.id = o.initiator_id
     WHERE o.id = $1`,
    [opportunityId],
  )
  const opp = rows[0]
  if (!opp) throw bad(404, 'Opportunity not found.')

  const admin = viewerId ? await isUserAdmin({ query }, viewerId) : false
  const isOwner = Boolean(viewerId && opp.initiator_id === viewerId)
  const canManage = isOwner || admin || await hasOrganiserPermission({ query }, viewerId, opp.programme_id, 'participant_management')

  let myParticipation = null
  if (viewerId && UUID.test(String(viewerId))) {
    const { rows: mp } = await query(
      'SELECT * FROM eoms_participations WHERE opportunity_id = $1 AND user_id = $2',
      [opportunityId, viewerId],
    )
    myParticipation = mp[0] || null
  }

  if (!canManage && opp.status === 'draft') throw bad(403, 'This opportunity is a private draft.')
  if (!canManage && opp.visibility === 'restricted') {
    const allowedGroups = Array.isArray(opp.restricted_group_ids) ? opp.restricted_group_ids.map(String) : []
    const isAllowed = Boolean(viewerId && (allowedGroups.includes(String(viewerId)) || myParticipation))
    if (!isAllowed) {
      throw bad(403, 'This opportunity is restricted to authorised users.')
    }
  }
  if (!canManage && opp.visibility === 'invitation_only' && !myParticipation) {
    throw bad(403, 'This opportunity is invitation-only.')
  }

  const [{ rows: linkedOut }, { rows: linkedIn }, { rows: history }, { rows: agreements }, { rows: records }] = await Promise.all([
    query(`SELECT l.relationship_label, o.id, o.title, o.engagement_type, o.status
           FROM eoms_linked_engagements l JOIN eoms_opportunities o ON o.id = l.target_opportunity_id
           WHERE l.source_opportunity_id = $1`, [opportunityId]),
    query(`SELECT l.relationship_label, o.id, o.title, o.engagement_type, o.status
           FROM eoms_linked_engagements l JOIN eoms_opportunities o ON o.id = l.source_opportunity_id
           WHERE l.target_opportunity_id = $1`, [opportunityId]),
    canManage
      ? query(`SELECT c.*, u.username AS actor_username FROM eoms_change_logs c LEFT JOIN users u ON u.id = c.actor_id
               WHERE c.opportunity_id = $1 ORDER BY c.created_at DESC LIMIT 50`, [opportunityId])
      : Promise.resolve({ rows: [] }),
    canManage || myParticipation
      ? query(`SELECT * FROM eoms_agreements WHERE opportunity_id = $1 ORDER BY created_at DESC LIMIT 20`, [opportunityId])
      : Promise.resolve({ rows: [] }),
    canManage || myParticipation
      ? query(`SELECT * FROM eoms_engagement_records WHERE opportunity_id = $1 ORDER BY created_at DESC LIMIT 50`, [opportunityId])
      : Promise.resolve({ rows: [] }),
  ])

  let participants = []
  if (canManage) {
    const { rows: pRows } = await query(
      `SELECT p.*, u.username, u.full_name, u.avatar_url
       FROM eoms_participations p JOIN users u ON u.id = p.user_id
       WHERE p.opportunity_id = $1 ORDER BY p.updated_at DESC`,
      [opportunityId],
    )
    participants = pRows
  }

  const workflow = opp.engagement_type === 'investment_partnership'
    ? ENGAGEMENT_WORKFLOWS.investment_partnership[opp.workflow_branch || 'partnership']
    : ENGAGEMENT_WORKFLOWS[opp.engagement_type] || []

  return {
    opportunity: opp,
    can_manage: canManage,
    my_participation: myParticipation,
    participants,
    agreements,
    engagement_records: records,
    linked_from: linkedIn,
    linked_to: linkedOut,
    change_history: history,
    workflow_steps: workflow,
    allowed_next_statuses: OPPORTUNITY_TRANSITIONS[opp.status] || [],
  }
}

export async function createOpportunity(userId, body) {
  await assertEcosystemReady()
  const title = cleanText(body?.title, 160)
  if (title.length < 3) throw bad(400, 'Enter an opportunity title of at least 3 characters.')

  const engagementType = String(body?.engagement_type || '').trim()
  const workflowBranch = engagementType === 'investment_partnership'
    ? (body?.workflow_branch === 'investment' ? 'investment' : 'partnership')
    : null
  const channel = INITIATION_CHANNEL_KEYS.has(body?.initiation_channel) ? body.initiation_channel : 'subscriber_client'
  const visibility = OPPORTUNITY_VISIBILITY_KEYS.has(body?.visibility) ? body.visibility : 'public'
  const involvement = INVOLVEMENT_LEVEL_KEYS.has(body?.involvement_level) ? body.involvement_level : null
  const requestedRole = body?.initiator_role || (channel === 'chombutar' ? 'chombutar' : 'client')
  const organiserAccountId = UUID.test(String(body?.organiser_account_id || '')) ? body.organiser_account_id : null

  const authInfo = await assertCanInitiateOpportunity({ query }, userId, engagementType, requestedRole, organiserAccountId)
  if (channel === 'chombutar' && !authInfo.isAdmin) {
    throw bad(403, 'Only authorised ChombuTar officers can create ChombuTar-initiated opportunities.')
  }

  const status = body?.publish_now === true ? 'published' : 'draft'
  const closesAt = body?.closes_at ? new Date(body.closes_at) : null
  const opensAt = body?.opens_at ? new Date(body.opens_at) : null
  const deliveryMode = ['physical', 'virtual', 'hybrid'].includes(body?.delivery_mode) ? body.delivery_mode : 'hybrid'
  const sourceGateway = ['showroom', 'bentofield', 'hits_vibes', 'programme', 'eoms'].includes(body?.source_gateway) ? body.source_gateway : 'eoms'
  const linkedHatId = UUID.test(String(body?.linked_hat_id || '')) ? body.linked_hat_id : null
  const programmeId = UUID.test(String(body?.programme_id || '')) ? body.programme_id : null

  const client = await getClient()
  let created
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `INSERT INTO eoms_opportunities (
        title, engagement_type, workflow_branch, description, objectives, status, visibility,
        initiation_channel, involvement_level, source_gateway, linked_hat_id, programme_id,
        organiser_account_id, initiator_id, initiator_role, ownership_model,
        required_niches, required_skills, eligibility_rules, geographic_scope, location_label, country,
        delivery_mode, opens_at, closes_at, duration_label, schedule_summary,
        positions_total, financial_terms, non_financial_benefits, selection_criteria,
        required_documents, contact_arrangements, applicable_rules, type_specific_fields,
        is_sponsored, sponsored_label, published_at
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::text[],$18::text[],
        $19::jsonb,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29::jsonb,$30,$31,$32::text[],$33,$34,$35::jsonb,$36,$37,$38
      ) RETURNING *`,
      [
        title, engagementType, workflowBranch, cleanText(body?.description, 4000), cleanText(body?.objectives, 2000),
        status, visibility, channel, involvement, sourceGateway, linkedHatId, programmeId,
        organiserAccountId, userId, authInfo.role, cleanText(body?.ownership_model, 40) || null,
        cleanArray(body?.required_niches), cleanArray(body?.required_skills),
        JSON.stringify(body?.eligibility_rules && typeof body.eligibility_rules === 'object' ? body.eligibility_rules : {}),
        cleanText(body?.geographic_scope, 40) || 'national', cleanText(body?.location_label, 120) || null,
        cleanText(body?.country, 80) || null, deliveryMode,
        opensAt && !Number.isNaN(opensAt.getTime()) ? opensAt.toISOString() : null,
        closesAt && !Number.isNaN(closesAt.getTime()) ? closesAt.toISOString() : null,
        cleanText(body?.duration_label, 100) || null, cleanText(body?.schedule_summary, 300) || null,
        Math.max(1, Math.min(10000, Number(body?.positions_total) || 1)),
        JSON.stringify(body?.financial_terms && typeof body.financial_terms === 'object' ? body.financial_terms : {}),
        cleanText(body?.non_financial_benefits, 1000), cleanText(body?.selection_criteria, 1500),
        cleanArray(body?.required_documents), cleanText(body?.contact_arrangements, 500),
        cleanText(body?.applicable_rules, 2000),
        JSON.stringify(body?.type_specific_fields && typeof body.type_specific_fields === 'object' ? body.type_specific_fields : {}),
        body?.is_sponsored === true, body?.is_sponsored === true ? cleanText(body?.sponsored_label, 60) || 'Sponsored' : null,
        status === 'published' ? new Date().toISOString() : null,
      ],
    )
    created = rows[0]

    // Linked engagement lineage (Part III §11.5)
    if (UUID.test(String(body?.linked_source_opportunity_id || ''))) {
      await client.query(
        `INSERT INTO eoms_linked_engagements (source_opportunity_id, target_opportunity_id, relationship_label, created_by)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [body.linked_source_opportunity_id, created.id, cleanText(body?.linked_relationship_label, 60) || 'led_to', userId],
      )
    }

    await client.query(
      `INSERT INTO eoms_change_logs (opportunity_id, actor_id, action, is_material, new_state, reason)
       VALUES ($1, $2, $3, TRUE, $4::jsonb, $5)`,
      [created.id, userId, status === 'published' ? 'created_and_published' : 'draft_created',
       JSON.stringify({ status, visibility, engagement_type: engagementType }),
       authInfo.conditionalPendingVerification ? 'Conditional role queued pending verification' : 'Initial creation'],
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  return {
    ok: true,
    opportunity: created,
    conditional_verification_note: authInfo.conditionalPendingVerification
      ? 'This opportunity type is conditional for your current role; keep a verified role on file before final contracting.'
      : null,
  }
}

export async function updateOpportunityStatus(userId, body) {
  await assertEcosystemReady()
  const oppId = body?.opportunity_id
  const nextStatus = String(body?.status || '').trim()
  if (!UUID.test(String(oppId || '')) || !OPPORTUNITY_STATUS_KEYS.has(nextStatus)) {
    throw bad(400, 'Provide a valid opportunity ID and target status.')
  }
  const reason = cleanText(body?.reason, 500)

  const client = await getClient()
  let updated
  let affectedUsers = []
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM eoms_opportunities WHERE id = $1 FOR UPDATE', [oppId])
    const opp = rows[0]
    if (!opp) throw bad(404, 'Opportunity not found.')

    const admin = await isUserAdmin(client, userId)
    const isOwner = opp.initiator_id === userId
    const canEdit = isOwner || admin || await hasOrganiserPermission(client, userId, opp.programme_id, 'opportunity_publish')
    if (!canEdit) throw bad(403, 'You do not have permission to change this opportunity status.')
    if (nextStatus === 'suspended' && !admin) throw bad(403, 'Only administrators can suspend opportunities.')

    const allowed = OPPORTUNITY_TRANSITIONS[opp.status] || []
    if (opp.status !== nextStatus && !allowed.includes(nextStatus)) {
      throw bad(409, `Cannot move from "${opp.status}" to "${nextStatus}".`)
    }
    if (opp.status === 'applications_closed' && nextStatus === 'published' && reason.length < 6) {
      throw bad(400, 'Provide a reason when reopening a closed opportunity.')
    }

    const { rows: uRows } = await client.query(
      `UPDATE eoms_opportunities
       SET status = $2,
           published_at = CASE WHEN $2 = 'published' AND published_at IS NULL THEN NOW() ELSE published_at END,
           closed_at = CASE WHEN $2 = 'applications_closed' THEN NOW() ELSE closed_at END,
           completed_at = CASE WHEN $2 = 'completed' THEN NOW() ELSE completed_at END,
           suspended_reason = CASE WHEN $2 = 'suspended' THEN $3 ELSE suspended_reason END,
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [oppId, nextStatus, reason || null],
    )
    updated = uRows[0]

    await client.query(
      `INSERT INTO eoms_change_logs (opportunity_id, actor_id, action, is_material, previous_state, new_state, reason)
       VALUES ($1, $2, 'status_change', TRUE, $3::jsonb, $4::jsonb, $5)`,
      [oppId, userId, JSON.stringify({ status: opp.status }), JSON.stringify({ status: nextStatus }), reason || null],
    )

    if (nextStatus === 'cancelled' || nextStatus === 'suspended' || (opp.status === 'applications_closed' && nextStatus === 'published')) {
      const { rows: parts } = await client.query(
        `SELECT DISTINCT user_id FROM eoms_participations WHERE opportunity_id = $1 AND user_id != $2`,
        [oppId, userId],
      )
      affectedUsers = parts.map((p) => p.user_id)
    }

    // Auto-create/update permanent Engagement Record when completed (Record Type 4)
    if (nextStatus === 'completed') {
      const windowClose = new Date(Date.now() + 14 * 86400000).toISOString()
      const { rows: selectedParts } = await client.query(
        `SELECT id, user_id FROM eoms_participations WHERE opportunity_id = $1 AND status IN ('selected','negotiation','shortlisted','applied')`,
        [oppId],
      )
      for (const sp of selectedParts) {
        const { rows: exists } = await client.query(
          `SELECT 1 FROM eoms_engagement_records WHERE opportunity_id = $1 AND participation_id = $2`,
          [oppId, sp.id],
        )
        if (!exists.length) {
          await client.query(
            `INSERT INTO eoms_engagement_records (opportunity_id, participation_id, engagement_type, workflow_branch, initiator_id, participant_id, outcome_status, rating_window_closes_at, completed_at)
             VALUES ($1,$2,$3,$4,$5,$6,'completed',$7,NOW())`,
            [oppId, sp.id, opp.engagement_type, opp.workflow_branch, opp.initiator_id, sp.user_id, windowClose],
          )
        }
      }
    }

    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  for (const uid of affectedUsers) {
    await notifyUser({
      userId: uid,
      type: 'employment_opportunity_change',
      title: `Opportunity update: ${updated.title}`,
      body: `Status changed to ${nextStatus.replace(/_/g, ' ')}${reason ? ` — ${reason}` : ''}`,
      linkUrl: `/opportunities?id=${updated.id}`,
      metadata: { opportunity_id: updated.id, status: nextStatus },
    }).catch(() => {})
  }

  return { ok: true, opportunity: updated }
}

// Controlled editing of published opportunities (Part III §10.6 A)
export async function editOpportunity(userId, body) {
  await assertEcosystemReady()
  const oppId = body?.opportunity_id
  if (!UUID.test(String(oppId || ''))) throw bad(400, 'Invalid opportunity ID.')
  const { rows: curRows } = await query('SELECT * FROM eoms_opportunities WHERE id = $1', [oppId])
  const cur = curRows[0]
  if (!cur) throw bad(404, 'Opportunity not found.')
  const admin = await isUserAdmin({ query }, userId)
  if (cur.initiator_id !== userId && !admin && !(await hasOrganiserPermission({ query }, userId, cur.programme_id, 'opportunity_publish'))) {
    throw bad(403, 'Not authorised to edit this opportunity.')
  }
  const title = body?.title ? cleanText(body.title, 160) : cur.title
  const description = body?.description !== undefined ? cleanText(body.description, 4000) : cur.description
  const closesAt = body?.closes_at ? new Date(body.closes_at).toISOString() : cur.closes_at
  const isMaterial = body?.is_material === true || title !== cur.title || closesAt !== cur.closes_at
  const { rows } = await query(
    `UPDATE eoms_opportunities SET title=$2, description=$3, closes_at=$4, updated_at=NOW() WHERE id=$1 RETURNING *`,
    [oppId, title, description, closesAt],
  )
  await query(
    `INSERT INTO eoms_change_logs (opportunity_id, actor_id, action, is_material, previous_state, new_state, reason, consent_required)
     VALUES ($1,$2,'edit',$3,$4::jsonb,$5::jsonb,$6,$7)`,
    [oppId, userId, isMaterial, JSON.stringify({ title: cur.title, closes_at: cur.closes_at }),
     JSON.stringify({ title, closes_at: closesAt }), cleanText(body?.reason, 300) || 'Updated details', isMaterial && cur.status === 'active'],
  )
  if (isMaterial) {
    const { rows: parts } = await query(`SELECT DISTINCT user_id FROM eoms_participations WHERE opportunity_id=$1 AND user_id!=$2`, [oppId, userId])
    for (const p of parts) {
      await notifyUser({
        userId: p.user_id,
        type: 'employment_opportunity_change',
        title: `Details updated: ${title}`,
        body: 'Review the updated opportunity terms or deadline.',
        linkUrl: `/opportunities?id=${oppId}`,
        metadata: { opportunity_id: oppId },
      }).catch(() => {})
    }
  }
  return { ok: true, opportunity: rows[0] }
}

// Distinct user actions: Save, Express Interest, Apply, Withdraw, Accept/Decline Invitation (Part VII §23)
export async function recordParticipationAction(userId, body) {
  await assertEcosystemReady()
  const oppId = body?.opportunity_id
  const action = String(body?.action || '').trim()
  if (!UUID.test(String(oppId || ''))) throw bad(400, 'Invalid opportunity ID.')

  const actionToStatus = {
    save: 'saved',
    express_interest: 'interested',
    apply: 'applied',
    withdraw: 'withdrawn',
    accept_invitation: 'under_review',
    decline_invitation: 'declined',
  }
  const targetStatus = actionToStatus[action]
  if (!targetStatus) throw bad(400, 'Unsupported participation action.')

  const { rows: oppRows } = await query('SELECT * FROM eoms_opportunities WHERE id = $1', [oppId])
  const opp = oppRows[0]
  if (!opp) throw bad(404, 'Opportunity not found.')

  if (action === 'apply' && opp.status !== 'published') {
    throw bad(409, 'Applications are not currently open for this opportunity.')
  }
  if (action === 'apply' && opp.closes_at && new Date(opp.closes_at) <= new Date()) {
    await autoCloseExpiredOpportunities()
    throw bad(409, 'The application deadline for this opportunity has passed.')
  }

  const { rows: existingRows } = await query(
    'SELECT * FROM eoms_participations WHERE opportunity_id = $1 AND user_id = $2',
    [oppId, userId],
  )
  const existing = existingRows[0]
  if (action === 'apply' && existing && ['applied', 'under_review', 'shortlisted', 'negotiation', 'selected'].includes(existing.status)) {
    throw bad(409, 'You have already applied to this opportunity.')
  }
  if (['accept_invitation', 'decline_invitation'].includes(action) && (!existing || existing.status !== 'invited')) {
    throw bad(409, 'No active invitation found for this opportunity.')
  }

  const coverNote = cleanText(body?.cover_note, 2000) || null
  const { rows } = await query(
    `INSERT INTO eoms_participations (opportunity_id, user_id, status, eligibility_status, cover_note, applied_at, withdrawn_at, updated_at)
     VALUES ($1,$2,$3,'eligible',$4,$5,$6,NOW())
     ON CONFLICT (opportunity_id, user_id) DO UPDATE SET
       status = EXCLUDED.status,
       cover_note = COALESCE(EXCLUDED.cover_note, eoms_participations.cover_note),
       applied_at = CASE WHEN EXCLUDED.status = 'applied' THEN COALESCE(eoms_participations.applied_at, NOW()) ELSE eoms_participations.applied_at END,
       withdrawn_at = CASE WHEN EXCLUDED.status = 'withdrawn' THEN NOW() ELSE eoms_participations.withdrawn_at END,
       updated_at = NOW()
     RETURNING *`,
    [oppId, userId, targetStatus, coverNote, targetStatus === 'applied' ? new Date().toISOString() : null, targetStatus === 'withdrawn' ? new Date().toISOString() : null],
  )

  if (action === 'apply' || action === 'express_interest') {
    await notifyUser({
      userId: opp.initiator_id,
      type: 'application_eoms_update',
      title: action === 'apply' ? `New application: ${opp.title}` : `Interest expressed: ${opp.title}`,
      body: coverNote ? coverNote.slice(0, 140) : 'Open the opportunity workspace to review.',
      linkUrl: `/opportunities?id=${oppId}`,
      metadata: { opportunity_id: oppId, participation_id: rows[0].id },
    }).catch(() => {})
  }

  return { ok: true, participation: rows[0] }
}

// Manager sends invitation or updates applicant status (Part VII §23.1 & §23.2)
export async function manageParticipant(actorId, body) {
  await assertEcosystemReady()
  const oppId = body?.opportunity_id
  const targetUserId = body?.user_id
  const nextStatus = String(body?.status || '').trim()
  if (!UUID.test(String(oppId || '')) || !UUID.test(String(targetUserId || ''))) {
    throw bad(400, 'Valid opportunity and participant IDs are required.')
  }
  if (!PARTICIPATION_STATUS_KEYS.has(nextStatus)) throw bad(400, 'Invalid participation status.')

  const { rows: oppRows } = await query('SELECT * FROM eoms_opportunities WHERE id = $1', [oppId])
  const opp = oppRows[0]
  if (!opp) throw bad(404, 'Opportunity not found.')
  const admin = await isUserAdmin({ query }, actorId)
  const canManage = opp.initiator_id === actorId || admin || await hasOrganiserPermission({ query }, actorId, opp.programme_id, 'screening_selection')
  if (!canManage) throw bad(403, 'Not authorised to manage participants for this opportunity.')

  const note = cleanText(body?.note, 600) || null
  const deadline = body?.invitation_deadline ? new Date(body.invitation_deadline).toISOString() : null
  const { rows } = await query(
    `INSERT INTO eoms_participations (opportunity_id, user_id, status, invitation_terms, invitation_deadline, invited_by, decision_note, decided_at, updated_at)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,NOW())
     ON CONFLICT (opportunity_id, user_id) DO UPDATE SET
       status = EXCLUDED.status,
       invitation_terms = COALESCE(EXCLUDED.invitation_terms, eoms_participations.invitation_terms),
       invitation_deadline = COALESCE(EXCLUDED.invitation_deadline, eoms_participations.invitation_deadline),
       invited_by = COALESCE(EXCLUDED.invited_by, eoms_participations.invited_by),
       decision_note = COALESCE(EXCLUDED.decision_note, eoms_participations.decision_note),
       decided_at = CASE WHEN EXCLUDED.status IN ('selected','not_selected','shortlisted') THEN NOW() ELSE eoms_participations.decided_at END,
       updated_at = NOW()
     RETURNING *`,
    [
      oppId, targetUserId, nextStatus,
      nextStatus === 'invited' ? JSON.stringify(body?.invitation_terms || { role: opp.title, note }) : null,
      nextStatus === 'invited' ? deadline : null,
      nextStatus === 'invited' ? actorId : null,
      note,
      ['selected', 'not_selected', 'shortlisted'].includes(nextStatus) ? new Date().toISOString() : null,
    ],
  )

  await notifyUser({
    userId: targetUserId,
    type: nextStatus === 'invited' ? 'employment_invitation' : 'application_status_update',
    title: nextStatus === 'invited' ? `Invitation: ${opp.title}` : `Application update: ${opp.title}`,
    body: `Status: ${nextStatus.replace(/_/g, ' ')}${note ? ` — ${note}` : ''}`,
    linkUrl: nextStatus === 'invited' ? `/matches?section=invitations` : `/opportunities?id=${oppId}`,
    metadata: { opportunity_id: oppId, status: nextStatus },
  }).catch(() => {})

  return { ok: true, participation: rows[0] }
}

// Report fraudulent/misleading/duplicate/discriminatory opportunity (Part III §10.8)
export async function reportOpportunity(userId, body) {
  await assertEcosystemReady()
  const oppId = body?.opportunity_id
  const category = String(body?.category || 'other')
  const details = cleanText(body?.details, 1500)
  if (!UUID.test(String(oppId || '')) || details.length < 10) {
    throw bad(400, 'Select an opportunity and describe the concern (min 10 characters).')
  }
  const valid = new Set(['fraudulent', 'misleading', 'duplicate', 'discriminatory', 'exploitative', 'other'])
  const { rows } = await query(
    `INSERT INTO eoms_opportunity_reports (opportunity_id, reporter_id, category, details)
     VALUES ($1,$2,$3,$4) RETURNING *`,
    [oppId, userId, valid.has(category) ? category : 'other', details],
  )
  return { ok: true, report: rows[0] }
}

// External Organiser Accounts (Part VI §18)
export async function createOrganiserAccount(userId, body) {
  await assertEcosystemReady()
  const name = cleanText(body?.organisation_name, 140)
  if (name.length < 2) throw bad(400, 'Enter an organisation name.')
  const { rows } = await query(
    `INSERT INTO external_organiser_accounts (owner_user_id, organisation_name, organisation_type, contact_email, website, status)
     VALUES ($1,$2,$3,$4,$5,'pending') RETURNING *`,
    [userId, name, cleanText(body?.organisation_type, 60) || 'organisation', cleanText(body?.contact_email, 160) || null, cleanText(body?.website, 240) || null],
  )
  return { ok: true, organiser: rows[0] }
}

export async function listOrganiserAccounts(actorId, { mine = false } = {}) {
  await assertEcosystemReady()
  const admin = await isUserAdmin({ query }, actorId)
  if (!mine && !admin) throw bad(403, 'Administrator access required.')
  const { rows } = await query(
    `SELECT o.*, u.username AS owner_username, u.full_name AS owner_name,
            (SELECT json_agg(json_build_object('programme_id', p.programme_id, 'permission_domain', p.permission_domain, 'granted', p.granted))
             FROM organiser_programme_permissions p WHERE p.organiser_account_id = o.id) AS scoped_permissions
     FROM external_organiser_accounts o
     JOIN users u ON u.id = o.owner_user_id
     ${mine ? 'WHERE o.owner_user_id = $1' : ''}
     ORDER BY o.created_at DESC LIMIT 100`,
    mine ? [actorId] : [],
  )
  return { organisers: rows }
}

export async function adminUpdateOrganiser(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const orgId = body?.organiser_account_id
  if (!UUID.test(String(orgId || ''))) throw bad(400, 'Invalid organiser account ID.')
  const status = ['pending', 'active', 'restricted', 'suspended'].includes(body?.status) ? body.status : null
  const canIssue = typeof body?.can_issue_chombutar_recognition === 'boolean' ? body.can_issue_chombutar_recognition : null
  const { rows } = await query(
    `UPDATE external_organiser_accounts
     SET status = COALESCE($2, status),
         can_issue_chombutar_recognition = COALESCE($3, can_issue_chombutar_recognition),
         oversight_notes = COALESCE($4, oversight_notes),
         approved_by = CASE WHEN $2 = 'active' THEN $5 ELSE approved_by END,
         approved_at = CASE WHEN $2 = 'active' THEN NOW() ELSE approved_at END,
         updated_at = NOW()
     WHERE id = $1 RETURNING *`,
    [orgId, status, canIssue, cleanText(body?.oversight_notes, 600) || null, adminId],
  )
  if (!rows[0]) throw bad(404, 'Organiser account not found.')
  await query(
    `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES ($1,'organiser_updated','external_organiser_account',$2,$3::jsonb)`,
    [adminId, orgId, JSON.stringify({ status, can_issue_chombutar_recognition: canIssue })],
  )
  return { ok: true, organiser: rows[0] }
}

export async function adminAssignOrganiserPermission(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const orgId = body?.organiser_account_id
  const progId = body?.programme_id
  const domain = String(body?.permission_domain || '')
  if (!UUID.test(String(orgId || '')) || !UUID.test(String(progId || '')) || !PERMISSION_DOMAIN_KEYS.has(domain)) {
    throw bad(400, 'Valid organiser ID, programme ID, and permission domain required.')
  }
  const granted = body?.granted !== false
  const { rows } = await query(
    `INSERT INTO organiser_programme_permissions (organiser_account_id, programme_id, permission_domain, granted, granted_by)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (organiser_account_id, programme_id, permission_domain) DO UPDATE SET
       granted = EXCLUDED.granted, granted_by = EXCLUDED.granted_by, granted_at = NOW()
     RETURNING *`,
    [orgId, progId, domain, granted, adminId],
  )
  await query(
    `INSERT INTO governance_audit_logs (actor_id, action, entity_type, entity_id, details)
     VALUES ($1,'organiser_permission_scoped','programme',$2,$3::jsonb)`,
    [adminId, progId, JSON.stringify({ organiser_account_id: orgId, domain, granted })],
  )
  return { ok: true, permission: rows[0] }
}

export async function adminVerifyUserRole(adminId, body) {
  await assertEcosystemReady()
  if (!(await isUserAdmin({ query }, adminId))) throw bad(403, 'Administrator access required.')
  const targetUserId = body?.user_id
  const roleType = String(body?.role_type || '')
  const status = ['pending', 'verified', 'suspended', 'revoked'].includes(body?.status) ? body.status : 'verified'
  if (!UUID.test(String(targetUserId || '')) || !VERIFIED_ROLE_TYPE_SET.has(roleType)) {
    throw bad(400, 'Valid user ID and role type required.')
  }
  const { rows } = await query(
    `INSERT INTO user_verified_roles (user_id, role_type, status, evidence_note, verified_by, verified_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,CASE WHEN $3='verified' THEN NOW() ELSE NULL END,NOW())
     ON CONFLICT (user_id, role_type) DO UPDATE SET
       status=EXCLUDED.status, evidence_note=EXCLUDED.evidence_note,
       verified_by=EXCLUDED.verified_by,
       verified_at=CASE WHEN EXCLUDED.status='verified' THEN NOW() ELSE user_verified_roles.verified_at END,
       updated_at=NOW()
     RETURNING *`,
    [targetUserId, roleType, status, cleanText(body?.evidence_note, 400) || null, adminId],
  )
  return { ok: true, role: rows[0] }
}
