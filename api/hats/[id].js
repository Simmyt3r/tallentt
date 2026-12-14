import { query, getClient } from '../_lib/db.js'
import { redactHatEngagement, publicOrbitSummary } from '../_lib/engagementPrivacy.js'
import {onlinePresenceExpression} from '../_lib/onlinePresence.js'
import {accountOrbit} from '../_lib/accountOrbit.js'
import { getSessionUser } from '../_lib/auth.js'
import { json, methodNotAllowed, readBody, isVerifiedName } from '../_lib/http.js'
import { computeOrbitScore } from '../_lib/orbitScore.js'
import { showroomTextIssue } from '../_lib/showroomEligibility.js'
import { newMediaScreeningStatus } from '../_lib/showroomMediaScreening.js'
import { verifyNewHatMedia, claimHatMediaPermits } from '../_lib/hatMediaUpload.js'
import { getHatPresentationMap, saveHatPresentation, saveHatPurpose } from '../_lib/hatPresentation.js'
import { normalizeHatReaction } from '../../shared/hatPurpose.js'
import {awardPublishedShowcase} from '../_lib/verifiedMilestones.js'
import { HAT_TYPES, DELIVERY_MODES, HAT_TITLE_MAX, HAT_DESCRIPTION_MAX, HAT_NAME_MAX, normalizePricing, normalizeAvailableDays, normalizeHiringDuration } from '../_lib/hatFields.js'
import { createApplicationRequest, notifyApplicationState, respondApplicationDeal, upsertDealReadState } from '../_lib/myDeals.js'
import { normalizeEngagementPayload, publicEngagementSummary, statusForHatRole } from '../../shared/engagementTypes.js'

let reactionColumnReady = null
async function ensureHatLikesReactionColumn() {
  if (reactionColumnReady) return reactionColumnReady
  reactionColumnReady = query(`ALTER TABLE hat_likes ADD COLUMN IF NOT EXISTS reaction TEXT NOT NULL DEFAULT 'like'`)
    .catch(() => { reactionColumnReady = null })
  return reactionColumnReady
}

async function getReactionBreakdown(hatId) {
  const counts = { total: 0 }
  try {
    await ensureHatLikesReactionColumn()
    const { rows } = await query(
      `SELECT reaction, COUNT(*)::int AS count FROM hat_likes WHERE hat_id = $1 GROUP BY reaction`,
      [hatId],
    )
    for (const row of rows) {
      const key = normalizeHatReaction(row.reaction) || 'like'
      const n = Number(row.count || 0)
      counts[key] = (counts[key] || 0) + n
      counts.total += n
    }
  } catch { /* hat_likes unavailable */ }
  return counts
}

async function hasEngagementColumns() {
  try {
    const { rows } = await query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'hats' AND column_name = 'engagement_type' LIMIT 1`,
    )
    return rows.length > 0
  } catch {
    return false
  }
}

async function getHat(id, viewerId) {
  const { rows } = await query(
    `SELECT h.*,
            u.avatar_url as owner_avatar,
            u.full_name as owner_full_name,
            u.username as owner_username,
            u.created_at as owner_joined_at,
            u.role as owner_role,
            u.company_suffix as owner_company_suffix,
            u.bio as owner_bio,
            (to_jsonb(u)->>'profile_statement') AS owner_profile_statement,
            u.location as owner_location,
            u.lga as owner_lga,
            u.country as owner_country,
            ${await onlinePresenceExpression('h.user_id')} AS owner_online,
            -- Same "N jobs"/"N hires" completed-engagement count as the feed
            -- listing (api/hats/index.js) — kept identical so a card looks
            -- the same whether it came from the feed or a direct /hat/:id
            -- load. See that file's comment for why this reuses escrows
            -- rather than a new table.
            (SELECT COUNT(*)::int FROM escrows e
               WHERE e.status = 'released'
                 AND ((h.role = 'talent' AND e.talent_id = h.user_id)
                   OR (h.role = 'client' AND e.client_id = h.user_id))
            ) AS hires
     FROM hats h LEFT JOIN users u ON u.id = h.user_id WHERE h.id = $1`,
    [id],
  )
  if (!rows[0]) return null
  const { rows: media } = await query(
    `SELECT id, hat_id, url, public_id, type, caption, screening_status FROM hat_media WHERE hat_id = $1 ORDER BY created_at, id`,
    [id],
  )
  let likedByMe = false
  let myReaction = null
  if (viewerId) {
    try {
      await ensureHatLikesReactionColumn()
      const { rows: likeRows } = await query(
        `SELECT reaction FROM hat_likes WHERE hat_id = $1 AND user_id = $2`,
        [id, viewerId],
      )
      likedByMe = likeRows.length > 0
      myReaction = likeRows[0] ? (normalizeHatReaction(likeRows[0].reaction) || 'like') : null
    } catch (likeErr) {
      // hat_likes may not exist yet if db/patch-views-likes.sql hasn't
      // been run — don't let that break fetching the hat itself.
      console.error('liked_by_me lookup failed (has patch-views-likes.sql been run?):', likeErr)
    }
  }
  const isOwner = Boolean(viewerId && viewerId === rows[0].user_id)
  const reactionCounts = isOwner ? await getReactionBreakdown(id) : undefined
  // The viewer's own application against this hat, if any — { id, status }
  // or null. Powers has_applied below and lets TalentProfile/the detail
  // modal show "Applied" instead of a raw Apply button.
  let myApplication = null
  if (viewerId) {
    try {
      const { rows: appRows } = await query(
        `SELECT id, status FROM applications WHERE hat_id = $1 AND applicant_id = $2`,
        [id, viewerId],
      )
      myApplication = appRows[0] || null
    } catch (appErr) {
      // applications may not exist yet if db/patch-applications.sql hasn't
      // been run — don't let that break fetching the hat itself.
      console.error('my_application lookup failed (has patch-applications.sql been run?):', appErr)
    }
  }
  const presentations = await getHatPresentationMap([id])
  return {
    ...redactHatEngagement(rows[0],{own:isOwner}),
    media,
    bento_accent: presentations[id]?.accent || 'electric',
    showroom_template: presentations[id]?.template || 'minimal',
    bento_mode: presentations[id]?.bento_mode || 'standard',
    flyer_public_id: presentations[id]?.flyer_public_id || null,
    card_purpose: presentations[id]?.card_purpose || null,
    confidence: rows[0].orbit_score,
    liked_by_me: likedByMe,
    my_reaction: myReaction,
    ...(isOwner ? { reaction_counts: reactionCounts } : {}),
    my_application: myApplication,
  }
}

// Builds the normalized card-detail shape BentoCardDetailModal needs. This
// is purely a mapped/derived view over the same hats + users data getHat()
// already fetches (plus a check against the existing escrows table) — no
// new tables or columns. Only returned for ?include=owner so the legacy
// `{ hat }` shape below stays untouched for existing consumers (HatForm,
// TalentProfile, Showroom, etc).
async function buildCardDetail(hat, viewerId) {
  const location = [hat.lga, hat.country].filter(Boolean).join(', ') || null
  const ownerLocation =
    hat.owner_location || [hat.owner_lga, hat.owner_country].filter(Boolean).join(', ') || null
  const rawBio = hat.owner_bio || ''
  const bioShort = rawBio ? (rawBio.length > 140 ? rawBio.slice(0, 140) + '…' : rawBio) : null

  // "Booked" reuses the existing escrows system — a client with a
  // secured/released escrow against this hat has effectively booked it.
  // There's no separate bookings table to invent here.
  let hasBooked = false
  if (viewerId) {
    try {
      const { rows } = await query(
        `SELECT 1 FROM escrows WHERE hat_id = $1 AND client_id = $2 AND status IN ('secured','released') LIMIT 1`,
        [hat.id, viewerId],
      )
      hasBooked = rows.length > 0
    } catch (err) {
      console.error('has_booked lookup failed:', err)
    }
  }

  // A pending or accepted row in `applications` (see getHat's my_application)
  // means the viewer has an active application on this hat.
  const hasApplied = Boolean(hat.my_application && ['pending', 'accepted'].includes(hat.my_application.status))

  // Only confirmed records are counted. Do not infer badges, misconduct,
  // verification by government institutions or employment history.
  const {rows:ownerStats}=await query(`SELECT
      COUNT(*) FILTER (WHERE status='released' AND talent_id=$1)::int AS completed_jobs,
      COUNT(*) FILTER (WHERE status='released' AND client_id=$1)::int AS successful_hires,
      COUNT(*) FILTER (WHERE work_status='disputed')::int AS open_disputes
    FROM escrows WHERE talent_id=$1 OR client_id=$1`,[hat.user_id])
  const stats=ownerStats[0] || {}
  let applications=0,activeApplications=0
  try {
    const {rows}=await query(`SELECT COUNT(*)::int AS applications,
      COUNT(*) FILTER (WHERE status IN ('pending','accepted'))::int AS active
      FROM applications WHERE hat_id=$1`,[hat.id])
    applications=Number(rows[0]?.applications||0)
    activeApplications=Number(rows[0]?.active||0)
  }catch(err){console.error('Hat application aggregate unavailable',err)}
  const {rows:bookingCounts}=await query(`SELECT
    COUNT(*) FILTER(WHERE status IN ('not_funded','secured','released'))::int AS bookings,
    COUNT(*) FILTER(WHERE status='secured')::int AS active_bookings
    FROM escrows WHERE hat_id=$1`,[hat.id])
  const bookingSummary=bookingCounts[0]||{}
  let phone=null
  if(viewerId){
    if(viewerId===hat.user_id){
      const {rows}=await query('SELECT phone FROM users WHERE id=$1',[hat.user_id])
      phone=rows[0]?.phone||null
    }else{
      const {rows}=await query(`SELECT u.phone FROM users u
        WHERE u.id=$1 AND EXISTS(
          SELECT 1 FROM escrows e
          WHERE e.contacts_unlocked=TRUE AND e.status IN ('secured','released')
            AND ((e.client_id=$2 AND e.talent_id=$1)
              OR (e.talent_id=$2 AND e.client_id=$1))
        )`,[hat.user_id,viewerId])
      phone=rows[0]?.phone||null
    }
  }
  const {rows:accountHats}=await query(`SELECT COUNT(*)::int AS total,
    COUNT(*) FILTER (WHERE active=TRUE)::int AS active
    FROM hats WHERE user_id=$1`,[hat.user_id])
  const orbit=publicOrbitSummary(await accountOrbit(hat.user_id).catch(()=>null))

  return {
    id: hat.id,
    title: hat.hat_title,
    reference: hat.id,
    is_open: hat.active === true && hat.availability === true,
    open_status: hat.active === true && hat.availability === true ? 'Open' : 'Closed',
    // Long-form requirements and short tagline remain distinct fields.
    description: hat.job_requirements || null,
    tagline: hat.motto || null,
    job_requirements: hat.job_requirements || null,
    hat_type: hat.hat_type || null,
    delivery_mode: hat.delivery_mode || null,
    job: {type:hat.hat_type||null,duration:hat.hiring_duration||null,
      location,applicants:applications,active_applicants:activeApplications,
      bookings:Number(bookingSummary.bookings||0),active_bookings:Number(bookingSummary.active_bookings||0),
      reference:hat.id,is_open:hat.active===true&&hat.availability===true},
    performance: {orbit,active_hats: Number(accountHats[0]?.active||0),total_hats:Number(accountHats[0]?.total||0),completed_jobs:Number(stats.completed_jobs||0),
      successful_hires:Number(stats.successful_hires||0),open_disputes:Number(stats.open_disputes||0)},
    media: (hat.media || []).map((m) => ({ id: m.id, url: m.url, type: m.type, caption: m.caption || null, screening_status: m.screening_status })),
    tags: hat.skills || [],
    category: hat.category || null,
    hiring_duration: hat.hiring_duration || null,
    engagement: publicEngagementSummary(hat),
    budget: {
      type: hat.price_type,
      currency: hat.currency || 'NGN',
      amount: hat.price_type === 'fixed' ? hat.rate ?? null : null,
      min: hat.price_type === 'range' ? hat.price_min ?? null : null,
      max: hat.price_type === 'range' ? hat.price_max ?? null : null,
      unit: hat.rate_unit === 'custom' ? hat.rate_unit_custom : hat.rate_unit || null,
      negotiable: Boolean(hat.price_negotiable),
    },
    location,
    created_at: hat.created_at,
    owner: {
      id: hat.user_id,
      name: hat.owner_full_name || hat.username,
      avatar_url: hat.owner_avatar || null,
      // The hat's own role (talent/client) — not the account-level role,
      // which can be 'dual' — since this is what the frontend already
      // uses to decide Book vs Apply (see BentoCard's `isTalent`).
      role: hat.role,
      handle: hat.owner_username || hat.username,
      is_verified: Boolean(hat.is_verified),
      // No reviews system exists — hat.rating is the only rating data on
      // file, and review_count safely defaults to 0 rather than inventing one.
      rating: Number(hat.rating || 0),
      review_count: 0,
      location: ownerLocation,
      bio_short: bioShort,
      statement: hat.owner_profile_statement || null,
      tagline: hat.owner_bio || null,
      joined_at: hat.owner_joined_at || null,
      is_online: Boolean(hat.owner_online),
      phone,
      contact_unlocked: Boolean(phone),
    },
    has_applied: hasApplied,
    has_booked: hasBooked,
  }
}

export default async function handler(req, res) {
  const id = req.query?.id || (req.url.match(/\/api\/hats\/([^/?]+)/) || [])[1]
  if (!id) return json(res, 400, { error: 'Missing id' })

  if (req.method === 'GET') {
    try {
      const session = getSessionUser(req)
      const hat = await getHat(id, session?.sub)
      if (!hat) return json(res, 404, { error: 'Hat not found' })

      // GET /api/hats/:id?include=owner — normalized shape for
      // BentoCardDetailModal. Extends this same endpoint rather than
      // adding a parallel one; plain GET keeps returning the legacy
      // `{ hat }` shape existing consumers already depend on.
      const url = new URL(req.url, `http://${req.headers.host}`)
      const include = (url.searchParams.get('include') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

      if (include.includes('owner')) {
        const card = await buildCardDetail(hat, session?.sub)
        return json(res, 200, card)
      }

      // GET /api/hats/:id?include=applications — owner-only list of who
      // applied to this hat, for MyHats. Reuses this same endpoint/function
      // rather than a dedicated one (see the [action] merge in
      // api/escrows for why — Vercel Hobby's 12-function cap).
      if (include.includes('applications')) {
        if (!session?.sub || hat.user_id !== session.sub) {
          return json(res, 403, { error: 'Forbidden' })
        }
        try {
          const { rows: applications } = await query(
            `SELECT a.id, a.status, a.message, a.created_at,
                    u.id as applicant_id, u.username, u.full_name, u.avatar_url,
                    u.role, u.company_suffix
             FROM applications a
             JOIN users u ON u.id = a.applicant_id
             WHERE a.hat_id = $1
             ORDER BY a.created_at DESC`,
            [id],
          )
          return json(res, 200, { hat, applications })
        } catch (appErr) {
          console.error('applications list failed (has patch-applications.sql been run?):', appErr)
          return json(res, 200, { hat, applications: [] })
        }
      }

      return json(res, 200, { hat })
    } catch (err) {
      console.error(err)
      return json(res, 500, { error: 'Failed to fetch hat' })
    }
  }

  if (req.method === 'PUT') {
    try {
      const session = getSessionUser(req)
      if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })

      const existing = await getHat(id)
      if (!existing) return json(res, 404, { error: 'Hat not found' })
      if (existing.user_id !== session.sub) return json(res, 403, { error: 'Forbidden' })

      const body = await readBody(req)

      // Adding media to a talent hat is how content reaches the Showroom, and
      // that is Talent-only: a pure Client account may not do it (talent and
      // dual accounts may). Only *new* media is checked, so a Client account
      // can still edit whatever it already owns.
      if (Array.isArray(body.media) && (body.role ?? existing.role) === 'talent') {
        const known = new Set((existing.media || []).map((m) => m.public_id))
        const addingMedia = body.media.some((m) => m?.public_id && !known.has(m.public_id))
        if (addingMedia) {
          const { rows: account } = await query(`SELECT role FROM users WHERE id = $1`, [session.sub])
          if (account[0]?.role === 'client') {
            return json(res, 403, { error: 'Only Talent accounts can add to the Showroom.' })
          }
        }
      }

      // Never accept username from client on update — keep account username
      const verified =
        body.verified_name != null ? isVerifiedName(body.verified_name) : existing.is_verified

      // A hat's role is fixed when it's created (applications hang off client
      // hats, escrows off talent hats) — re-sending the same role is fine,
      // changing it is not.
      if (body.role != null && body.role !== existing.role) {
        return json(res, 403, { error: "A Hat's role can't be changed after it's created." })
      }
      if (body.hat_title != null) {
        const nextTitle = String(body.hat_title).trim()
        if (!nextTitle) return json(res, 400, { error: 'A seeking title is required.' })
        if (nextTitle.length > HAT_TITLE_MAX) {
          return json(res, 400, { error: `Title must be ${HAT_TITLE_MAX} characters or fewer.` })
        }
        body.hat_title = nextTitle
      }
      if (body.hat_name != null) {
        const nextName = String(body.hat_name).trim()
        if (!nextName) return json(res, 400, { error: 'A name for this listing is required.' })
        if (nextName.length > HAT_NAME_MAX) {
          return json(res, 400, { error: `Name must be ${HAT_NAME_MAX} characters or fewer.` })
        }
        body.hat_name = nextName
      }
      if (body.motto != null && String(body.motto).length > HAT_DESCRIPTION_MAX) {
        return json(res, 400, { error: `Description must be ${HAT_DESCRIPTION_MAX} characters or fewer.` })
      }
      if (body.job_requirements != null && (typeof body.job_requirements !== 'string' || body.job_requirements.length > 3000)) {
        return json(res,400,{error:'Hat details must be 3,000 characters or fewer.'})
      }
      if (body.hat_type != null && !HAT_TYPES.includes(body.hat_type)) {
        return json(res, 400, { error: 'Invalid hat type.' })
      }
      if (body.delivery_mode != null && !DELIVERY_MODES.includes(body.delivery_mode)) {
        return json(res, 400, { error: 'Invalid delivery mode.' })
      }
      const duration = normalizeHiringDuration(body.hiring_duration, existing.role, existing.hiring_duration, body.hat_type || existing.hat_type)
      if (!duration.ok) return json(res, 400, { error: duration.error })

      // Pricing is only re-validated/re-normalized when the client actually
      // sent pricing fields this time — otherwise keep what's on file.
      const touchedPricing = ['price_type', 'rate', 'rate_unit', 'rate_unit_custom', 'price_min', 'price_max', 'price_negotiable'].some((k) => body[k] !== undefined)
      let pricingFields = {
        price_type: existing.price_type,
        rate: existing.rate,
        rate_unit: existing.rate_unit,
        rate_unit_custom: existing.rate_unit_custom,
        price_min: existing.price_min,
        price_max: existing.price_max,
        price_negotiable: existing.price_negotiable,
      }
      if (touchedPricing) {
        const merged = { ...existing, ...body }
        // Switching price type without saying anything about negotiability
        // starts from "not negotiable" rather than inheriting the old type's flag.
        if (body.price_negotiable === undefined && body.price_type && body.price_type !== existing.price_type) {
          merged.price_negotiable = false
        }
        const pricing = normalizePricing(merged, {
          engagementType: body.engagement_type ?? existing.engagement_type,
        })
        if (!pricing.ok) return json(res, 400, { error: pricing.error })
        pricingFields = pricing.fields
      }

      const nextSkills = body.skills ?? existing.skills ?? []
      const nextMotto = body.motto ?? existing.motto
      const nextAvail = body.availability != null ? body.availability : existing.availability
      const days = normalizeAvailableDays(body.available_days, existing.available_days)
      if (!days.ok) return json(res, 400, { error: days.error })

      const touchedEngagement = ['engagement_status', 'engagement_type', 'engagement_niche', 'engagement_fields']
        .some((k) => body[k] !== undefined)
      let nextEngagement = null
      if (touchedEngagement) {
        const engagement = normalizeEngagementPayload({
          engagement_status: body.engagement_status ?? statusForHatRole(existing.role),
          engagement_type: body.engagement_type ?? existing.engagement_type,
          engagement_niche: body.engagement_niche !== undefined ? body.engagement_niche : existing.engagement_niche,
          engagement_fields: body.engagement_fields !== undefined ? body.engagement_fields : existing.engagement_fields,
        }, { role: existing.role })
        if (!engagement.ok) return json(res, 400, { error: engagement.error })
        nextEngagement = engagement.value
      }

      // `media` is only replaced when the client actually sends it — a text-only
      // edit leaves existing media untouched. When it is sent, the array order
      // is the display order (index 0 = cover).
      const nextMedia = Array.isArray(body.media) ? body.media.filter((m) => m && m.url && m.public_id) : null
      const mediaCount = nextMedia ? nextMedia.length : existing.media?.length || 0
      const previousMedia = new Map((existing.media || []).map(m => [m.public_id, m]))
      // Resolve the policy BEFORE a DB transaction (the production pool has max:1).
      const newScreeningStatus = nextMedia ? await newMediaScreeningStatus() : null
      const verifiedPermits = nextMedia ? await verifyNewHatMedia(session.sub, nextMedia, existing.media || []) : []
      const supportsEngagement = nextEngagement ? await hasEngagementColumns() : false

      // Re-check visible Showroom text on new media and text edits.
      // Legacy content that fails is omitted from discovery until corrected.
      if (existing.role === 'talent' &&
          (nextMedia || body.hat_title != null || body.hat_name != null || body.motto != null)) {
        const issue = showroomTextIssue({
          title: [body.hat_title ?? existing.hat_title, body.hat_name ?? existing.hat_name].join(' '),
          motto: [nextMotto, body.job_requirements ?? existing.job_requirements].filter(Boolean).join('\n'),
          media: nextMedia || existing.media || [],
        })
        if (issue) return json(res, 422, { error: issue, code: 'SHOWROOM_TEXT_REJECTED' })
      }

      // The daily availability window can be cleared: `undefined` (key absent)
      // keeps what's on file, `null`/'' clears it.
      const windowValue = (incoming, current) => (incoming === undefined ? current ?? null : incoming || null)

      const orbitScore = computeOrbitScore({
        mediaCount,
        isVerified: verified,
        skillsCount: Array.isArray(nextSkills) ? nextSkills.length : 0,
        hasMotto: Boolean(nextMotto && String(nextMotto).trim()),
        hasPrice: pricingFields.price_type === 'fixed' ? pricingFields.rate > 0 : pricingFields.price_min > 0,
        availability: nextAvail,
        bookings: existing.bookings || 0,
        likes: existing.likes || 0,
        rating: existing.rating || 0,
      })

      // Media replacement and the hat update commit together, so a failure
      // can never leave a hat with its media half-deleted. (Only client.query
      // inside the transaction — the pool is size 1 in production.)
      const client = await getClient()
      try {
        await client.query('BEGIN')
        if (nextMedia) {
          await claimHatMediaPermits(client, session.sub, id, verifiedPermits)
          await client.query(`DELETE FROM hat_media WHERE hat_id = $1`, [id])
          for (let i = 0; i < nextMedia.length; i++) {
            const m = nextMedia[i]
            // created_at is staggered by index: NOW() is constant inside a
            // transaction, and reads order by created_at.
            await client.query(
              `INSERT INTO hat_media (hat_id, url, public_id, type, caption, created_at, screening_status)
               VALUES ($1,$2,$3,$4,$5, NOW() + $6::int * interval '1 millisecond', $7)`,
              [id, m.url, m.public_id, m.type || 'image', m.caption || null, i,
                previousMedia.get(m.public_id)?.url === m.url
                  ? (previousMedia.get(m.public_id).screening_status === 'processing'
                      ? 'pending' : previousMedia.get(m.public_id).screening_status || 'legacy')
                  : newScreeningStatus],
            )
          }
        }
        await client.query(
          `UPDATE hats SET
            hat_title = COALESCE($1, hat_title),
            hat_name = COALESCE($2, hat_name),
            verified_name = COALESCE($3, verified_name),
            is_verified = $4,
            category = COALESCE($5, category),
            skills = COALESCE($6, skills),
            hat_type = COALESCE($7, hat_type),
            hiring_duration = $8,
            delivery_mode = COALESCE($9, delivery_mode),
            country = COALESCE($10, country),
            country_flag = COALESCE($11, country_flag),
            currency = COALESCE($12, currency),
            lga = COALESCE($13, lga),
            motto = COALESCE($14, motto),
            -- Changing a published Fixed Hat to Range requires a fresh
            -- fee confirmation through the My Hats publication toggle.
            feed_visible = CASE WHEN $15 = 'range' AND price_type IS DISTINCT FROM 'range'
                                THEN false ELSE feed_visible END,
            price_type = $15,
            price_min = $16,
            price_max = $17,
            price_negotiable = $18,
            rate = $19,
            rate_unit = $20,
            rate_unit_custom = $21,
            availability = COALESCE($22, availability),
            -- A restricted listing cannot reactivate itself through owner edits.
            active = CASE WHEN EXISTS (
              SELECT 1 FROM showroom_review_state sr
              WHERE sr.hat_id = hats.id AND sr.status = 'restricted'
            ) THEN false ELSE COALESCE($23, active) END,
            available_days = $24,
            available_from = $25,
            available_to = $26,
            orbit_score = $27,
            job_requirements = COALESCE($29, job_requirements)
            ${supportsEngagement ? `, engagement_status = $30, engagement_type = $31, engagement_niche = $32, engagement_fields = $33::jsonb` : ''}
          WHERE id = $28`,
          [
            body.hat_title ?? null,
            body.hat_name ?? null,
            body.verified_name ?? null,
            verified,
            body.category ?? null,
            body.skills ?? null,
            body.hat_type ?? null,
            duration.value,
            body.delivery_mode ?? null,
            body.country ?? null,
            body.country_flag ?? null,
            body.currency ?? null,
            body.lga ?? null,
            body.motto ?? null,
            pricingFields.price_type,
            pricingFields.price_min,
            pricingFields.price_max,
            pricingFields.price_negotiable,
            pricingFields.rate,
            pricingFields.rate_unit,
            pricingFields.rate_unit_custom,
            body.availability ?? null,
            body.active ?? null,
            days.days,
            windowValue(body.available_from, existing.available_from),
            windowValue(body.available_to, existing.available_to),
            orbitScore,
            id,
            body.job_requirements != null ? body.job_requirements.trim() : null,
            ...(supportsEngagement ? [
              nextEngagement.engagement_status,
              nextEngagement.engagement_type,
              nextEngagement.engagement_niche,
              JSON.stringify(nextEngagement.engagement_fields),
            ] : []),
          ],
        )
        await awardPublishedShowcase(client,id)
        await client.query('COMMIT')
      } catch (txErr) {
        await client.query('ROLLBACK').catch(() => {})
        throw txErr
      } finally {
        client.release()
      }

      const hat = await getHat(id, session.sub)
      return json(res, 200, { hat })
    } catch (err) {
      console.error(err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to update hat' })
    }
  }

  // Lightweight engagement actions — unlike PUT, these aren't owner-only:
  // any logged-in user can view or like someone else's hat.
  if (req.method === 'PATCH') {
    try {
      const session = getSessionUser(req)
      if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })

      const existing = await getHat(id)
      if (!existing) return json(res, 404, { error: 'Hat not found' })

      const body = await readBody(req)
      let application = null
      let responseEscrow = null
      let alreadyApplied = false

      if (body.action === 'set_card_style') {
        const presentation = await saveHatPresentation(session.sub, id, {
          accent: body.accent, template: body.template,
          bentoMode: body.bentoMode, flyerPublicId: body.flyerPublicId,
        })
        return json(res, 200, { hat: {
          id, bento_accent: presentation.accent,
          showroom_template: presentation.template,
          bento_mode: presentation.bento_mode, flyer_public_id: presentation.flyer_public_id,
          card_purpose: presentation.card_purpose || null,
        } })
      }

      if (body.action === 'set_card_purpose') {
        const saved = await saveHatPurpose(session.sub, id, body.card_purpose)
        return json(res, 200, { hat: { id, card_purpose: saved.card_purpose || null } })
      }

      if (body.action === 'set_feed_visibility') {
        if (existing.user_id !== session.sub) return json(res, 403, { error: 'Forbidden' })
        if (typeof body.feed_visible !== 'boolean') {
          return json(res, 400, { error: 'feed_visible must be true or false.' })
        }
        // Check the current price type in the UPDATE itself so a concurrent
        // edit cannot publish a Range Hat without confirming the fee notice.
        const client=await getClient()
        try {
          await client.query('BEGIN')
          const { rows } = await client.query(
            `UPDATE hats SET feed_visible = $1
             WHERE id = $2 AND user_id = $3
               AND ($1 = false OR price_type IS DISTINCT FROM 'range' OR $4 = true)
             RETURNING id, feed_visible, price_type`,
            [body.feed_visible, id, session.sub, body.negotiation_fee_confirmed === true],
          )
          if (!rows[0]) {
            await client.query('ROLLBACK')
            return json(res, 409, {
              error: 'A negotiation fee applies. Confirm before showing this Hat in the feed.',
              code: 'NEGOTIATION_FEE_CONFIRMATION_REQUIRED',
            })
          }
          if(body.feed_visible) await awardPublishedShowcase(client,id)
          await client.query('COMMIT')
          return json(res, 200, { hat: rows[0] })
        } catch(error){
          await client.query('ROLLBACK').catch(()=>{})
          throw error
        } finally{client.release()}
      } else if (body.action === 'view') {
        await query(`UPDATE hats SET views = views + 1 WHERE id = $1`, [id])
      } else if (body.action === 'like') {
        const hasExplicitReaction = body.reaction !== undefined && body.reaction !== null && body.reaction !== ''
        const requestedReaction = hasExplicitReaction ? normalizeHatReaction(body.reaction) : null
        if (hasExplicitReaction && !requestedReaction) {
          return json(res, 400, { error: 'Invalid reaction.' })
        }
        await ensureHatLikesReactionColumn()
        const client = await getClient()
        let likeState = { liked: false, my_reaction: null, likes: existing.likes || 0 }
        try {
          await client.query('BEGIN')
          const { rows: curRows } = await client.query(
            `SELECT reaction FROM hat_likes WHERE hat_id = $1 AND user_id = $2`,
            [id, session.sub],
          )
          const current = curRows[0] ? (normalizeHatReaction(curRows[0].reaction) || 'like') : null
          if (!current) {
            const nextReaction = requestedReaction || 'like'
            await client.query(
              `INSERT INTO hat_likes (hat_id, user_id, reaction) VALUES ($1, $2, $3) ON CONFLICT (hat_id, user_id) DO NOTHING`,
              [id, session.sub, nextReaction],
            )
            const { rows: synced } = await client.query(
              `UPDATE hats SET likes = GREATEST(COALESCE(likes, 0) + 1, 0) WHERE id = $1 RETURNING likes`,
              [id],
            )
            likeState = { liked: true, my_reaction: nextReaction, likes: Number(synced[0]?.likes || 0) }
          } else if (!requestedReaction || current === requestedReaction) {
            await client.query(
              `DELETE FROM hat_likes WHERE hat_id = $1 AND user_id = $2`,
              [id, session.sub],
            )
            const { rows: synced } = await client.query(
              `UPDATE hats SET likes = GREATEST(COALESCE(likes, 0) - 1, 0) WHERE id = $1 RETURNING likes`,
              [id],
            )
            likeState = { liked: false, my_reaction: null, likes: Number(synced[0]?.likes || 0) }
          } else {
            await client.query(
              `UPDATE hat_likes SET reaction = $3 WHERE hat_id = $1 AND user_id = $2`,
              [id, session.sub, requestedReaction],
            )
            const { rows: synced } = await client.query(`SELECT likes FROM hats WHERE id = $1`, [id])
            likeState = { liked: true, my_reaction: requestedReaction, likes: Number(synced[0]?.likes || 0) }
          }
          await client.query('COMMIT')
        } catch (likeErr) {
          await client.query('ROLLBACK').catch(() => {})
          throw likeErr
        } finally {
          client.release()
        }
        const reactionCounts = await getReactionBreakdown(id)
        return json(res, 200, {
          hat: {
            id,
            liked_by_me: Boolean(likeState.liked),
            my_reaction: likeState.my_reaction,
            likes: Number(likeState.likes || 0),
            reaction_counts: reactionCounts,
          },
        })
      } else if (body.action === 'apply') {
        if (existing.user_id === session.sub) {
          return json(res, 400, { error: "You can't apply to your own Hat." })
        }
        if (existing.role !== 'client') {
          return json(res, 400, { error: 'Talent Hats are booked, not applied to.' })
        }
        const message = typeof body.message === 'string' ? body.message.slice(0, 500) : null
        const result = await createApplicationRequest(session.sub, id, message, {
          proposedAmount: body.proposed_amount,
          proposalMessage: body.proposal_message,
        })
        application = result.application
        alreadyApplied = result.alreadyApplied
      } else if (body.action === 'withdraw') {
        const { rows } = await query(
          `UPDATE applications SET status = 'withdrawn', updated_at = NOW()
           WHERE hat_id = $1 AND applicant_id = $2 AND status = 'pending'
           RETURNING *`,
          [id, session.sub],
        )
        application = rows[0] || null
        if (application) {
          const { rows: updatedEscrows } = await query(
            `UPDATE escrows SET status = 'cancelled', contacts_unlocked = false
             WHERE application_id = $1 AND status = 'not_funded' AND contacts_unlocked = false
             RETURNING id`,
            [application.id],
          )
          await upsertDealReadState(query, session.sub, 'application', application.id)
          if (updatedEscrows[0]?.id) {
            await upsertDealReadState(query, session.sub, 'escrow', updatedEscrows[0].id)
          }
          await notifyApplicationState(application.id, 'withdrawn', 'applicant')
        }
      } else if (body.action === 'respond_application') {
        if (existing.user_id !== session.sub) return json(res, 403, { error: 'Forbidden' })
        const { application_id, status } = body
        if (!application_id || !['accepted', 'rejected', 'pending'].includes(status)) {
          return json(res, 400, { error: 'application_id and a valid status are required.' })
        }
        const result = await respondApplicationDeal(session.sub, id, application_id, status)
        application = result.application
        responseEscrow = result.escrow || null
      } else {
        return json(res, 400, { error: 'Unknown action' })
      }

      const hat = await getHat(id, session.sub)
      return json(res, 200, { hat, application, escrow: responseEscrow, already_applied: alreadyApplied })
    } catch (err) {
      if (!err.status) console.error(err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to update engagement' })
    }
  }

  if (req.method === 'DELETE') {
    try {
      const session = getSessionUser(req)
      if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })
      const existing = await getHat(id)
      if (!existing) return json(res, 404, { error: 'Hat not found' })
      if (existing.user_id !== session.sub) return json(res, 403, { error: 'Forbidden' })
      await query(`DELETE FROM hats WHERE id = $1`, [id])
      return json(res, 200, { ok: true })
    } catch (err) {
      console.error(err)
      return json(res, 500, { error: 'Failed to delete hat' })
    }
  }

  return methodNotAllowed(res, ['GET', 'PUT', 'PATCH', 'DELETE'])
}
