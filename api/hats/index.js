// Path: api/hats/index.js
import { query, getClient } from '../_lib/db.js'
import { redactHatEngagement } from '../_lib/engagementPrivacy.js'
import { associateVouchCounts } from '../_lib/associates.js'
import {hatAllowance,enforceHatAllowance,awardPublishedShowcase,verifiedMilestonesReady} from '../_lib/verifiedMilestones.js'
import {onlinePresenceExpression} from '../_lib/onlinePresence.js'
import { getSessionUser } from '../_lib/auth.js'
import {publicSponsoredSlots,publicShowroomVideoSlots} from '../_lib/adPlacements.js'
import { json, methodNotAllowed, readBody, isVerifiedName } from '../_lib/http.js'
import { computeOrbitScore } from '../_lib/orbitScore.js'
import { getHatPresentationMap } from '../_lib/hatPresentation.js'
import { normalizeHatReaction } from '../../shared/hatPurpose.js'
import { showroomTextIssue } from '../_lib/showroomEligibility.js'
import { newMediaScreeningStatus } from '../_lib/showroomMediaScreening.js'
import { issueHatUploadPermit, verifyNewHatMedia, claimHatMediaPermits } from '../_lib/hatMediaUpload.js'
import {
  HAT_TYPES,
  DELIVERY_MODES,
  HAT_TITLE_MAX,
  HAT_DESCRIPTION_MAX,
  HAT_NAME_MAX,
  normalizePricing,
  normalizeAvailableDays,
  normalizeHiringDuration,
  resolveHatRole,
} from '../_lib/hatFields.js'
import { normalizeEngagementPayload, requiresMediaForEngagement } from '../../shared/engagementTypes.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

let reactionColumnReady = null
async function ensureHatLikesReactionColumn() {
  if (reactionColumnReady) return reactionColumnReady
  reactionColumnReady = query(`ALTER TABLE hat_likes ADD COLUMN IF NOT EXISTS reaction TEXT NOT NULL DEFAULT 'like'`)
    .catch(() => { reactionColumnReady = null })
  return reactionColumnReady
}

function encodeFeedCursor({ score, created_at, id }) {
  return Buffer.from(JSON.stringify({
    score: Number(score || 0),
    created_at: new Date(created_at).toISOString(),
    id,
  }), 'utf8').toString('base64url')
}

function decodeFeedCursor(raw) {
  if (!raw || typeof raw !== 'string') return null
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    if (!Number.isFinite(parsed?.score) || !parsed?.created_at || !UUID_RE.test(String(parsed?.id || ''))) {
      return null
    }
    const dt = new Date(parsed.created_at)
    if (Number.isNaN(dt.getTime())) return null
    return { score: Number(parsed.score), created_at: dt.toISOString(), id: String(parsed.id) }
  } catch {
    return null
  }
}

async function hasEngagementColumns(db = { query }) {
  try {
    const { rows } = await db.query(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'hats' AND column_name = 'engagement_type' LIMIT 1`,
    )
    return rows.length > 0
  } catch {
    return false
  }
}

async function attachMedia(hats, viewerId = null) {
  if (!hats.length) return hats
  const ids = hats.map((h) => h.id)
  const { rows } = await query(
    `SELECT id, hat_id, url, public_id, type, caption, screening_status FROM hat_media WHERE hat_id = ANY($1::uuid[]) ORDER BY created_at, id`,
    [ids],
  )
  const byHat = {}
  for (const m of rows) {
    if (!byHat[m.hat_id]) byHat[m.hat_id] = []
    byHat[m.hat_id].push(m)
  }
  await ensureHatLikesReactionColumn()
  const likedMap = new Map()
  if (viewerId) {
    try {
      const { rows: likes } = await query(
        `SELECT hat_id, reaction FROM hat_likes WHERE user_id = $1 AND hat_id = ANY($2::uuid[])`,
        [viewerId, ids],
      )
      for (const row of likes) {
        likedMap.set(row.hat_id, normalizeHatReaction(row.reaction) || 'like')
      }
    } catch {
      const { rows: likes } = await query(
        `SELECT hat_id FROM hat_likes WHERE user_id = $1 AND hat_id = ANY($2::uuid[])`,
        [viewerId, ids],
      )
      for (const row of likes) likedMap.set(row.hat_id, 'like')
    }
  }
  const ownedIds = viewerId ? hats.filter((h) => h.user_id === viewerId).map((h) => h.id) : []
  const ownerReactionCounts = {}
  if (ownedIds.length) {
    try {
      const { rows: countRows } = await query(
        `SELECT hat_id, reaction, COUNT(*)::int AS count FROM hat_likes WHERE hat_id = ANY($1::uuid[]) GROUP BY hat_id, reaction`,
        [ownedIds],
      )
      for (const row of countRows) {
        if (!ownerReactionCounts[row.hat_id]) ownerReactionCounts[row.hat_id] = { total: 0 }
        const key = normalizeHatReaction(row.reaction) || 'like'
        ownerReactionCounts[row.hat_id][key] = (ownerReactionCounts[row.hat_id][key] || 0) + Number(row.count || 0)
        ownerReactionCounts[row.hat_id].total += Number(row.count || 0)
      }
    } catch { /* hat_likes reaction breakdown unavailable */ }
  }
  const presentations = await getHatPresentationMap(ids)
  return hats.map((h) => {
    const isOwner = Boolean(viewerId && h.user_id === viewerId)
    const fallbackTotal = Number(h.likes || 0)
    const ownerCounts = isOwner
      ? (ownerReactionCounts[h.id] || (fallbackTotal > 0 ? { like: fallbackTotal, total: fallbackTotal } : { total: 0 }))
      : undefined
    return {
      ...h,
      media: byHat[h.id] || [],
      bento_accent: presentations[h.id]?.accent || 'electric',
      showroom_template: presentations[h.id]?.template || 'minimal',
      bento_mode: presentations[h.id]?.bento_mode || 'standard',
      flyer_public_id: presentations[h.id]?.flyer_public_id || null,
      card_purpose: presentations[h.id]?.card_purpose || null,
      confidence: h.orbit_score, // alias for UI
      liked_by_me: likedMap.has(h.id),
      my_reaction: likedMap.get(h.id) || null,
      ...(isOwner ? { reaction_counts: ownerCounts } : {}),
    }
  })
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    try {
      const session = getSessionUser(req)
      const requested = new URL(req.url,`http://${req.headers.host}`).searchParams
      if(requested.get('hat_allowance')==='1'){
        if(!session?.sub)return json(res,401,{error:'Sign in to see your Hat allowance.'})
        return json(res,200,await hatAllowance(session.sub))
      }
      const url = new URL(req.url, `http://${req.headers.host}`)
      if(url.searchParams.has('ad_video_slots')) return json(res,200,await publicShowroomVideoSlots(url.searchParams.get('ad_video_slots')))
      if(url.searchParams.has('ad_slots')) return json(res,200,await publicSponsoredSlots(url.searchParams.get('ad_slots')))
      const role = url.searchParams.get('role')

      if (url.searchParams.get('my_reviews') === '1') {
        if(!session?.sub)return json(res,401,{error:'Sign in to view Hat review updates.'})
        const {rows:table}=await query("SELECT to_regclass('hat_data_reviews') AS name")
        if(!table[0]?.name)return json(res,200,{reviews:[]})
        const {rows}=await query(`SELECT r.hat_id,r.decision,r.note,r.reviewed_at
          FROM hat_data_reviews r JOIN hats h ON h.id=r.hat_id
          WHERE h.user_id=$1 ORDER BY r.reviewed_at DESC`,[session.sub])
        return json(res,200,{reviews:rows})
      }
      // GET /api/hats?categories=1 — open category taxonomy. Kept here
      // instead of /api/categories so the app stays under Vercel Hobby's
      // serverless function cap after adding /api/admin.
      if (url.searchParams.get('my_media') === '1') {
        if (!session?.sub) return json(res,401,{error:'Sign in to view your media library.'})
        const {rows} = await query(`SELECT * FROM (
          SELECT DISTINCT ON(m.public_id)
            m.public_id,m.url,m.type,m.caption,m.screening_status,
            h.id AS source_hat_id,h.hat_title AS source_title,m.created_at
          FROM hat_media m JOIN hats h ON h.id=m.hat_id
          WHERE h.user_id=$1
            AND m.screening_status IN ('legacy','passed')
            AND m.type IN ('image','video')
          ORDER BY m.public_id,m.created_at DESC
        ) archived ORDER BY archived.created_at DESC LIMIT 200`,[session.sub])
        // Vibes photos have already passed upload ownership verification and
        // moderation. Include visible posts from the subscriber's own account.
        const {rows: available} = await query("SELECT to_regclass('vibes_posts') AS name")
        let vibesMedia=[]
        if (available[0]?.name) {
          const {rows: posts} = await query(`SELECT media,created_at FROM vibes_posts
            WHERE author_id=$1 AND deleted_at IS NULL AND moderation_status='visible'
            ORDER BY created_at DESC LIMIT 100`,[session.sub])
          vibesMedia=posts.flatMap(post => (Array.isArray(post.media) ? post.media : [])
            .filter(asset => asset?.public_id && asset?.url && asset?.type === 'image')
            .map(asset => ({
              public_id:asset.public_id,url:asset.url,type:'image',
              caption:null,screening_status:'passed',
              source_hat_id:null,source_title:'Vibes',created_at:post.created_at,
            })))
        }
        const {rows:galleryExists} = await query("SELECT to_regclass('showroom_gallery_posts') AS name")
        let galleryMedia=[]
        if (galleryExists[0]?.name) {
          const {rows:posts}=await query(`SELECT public_id,media_url,media_type,caption,created_at
            FROM showroom_gallery_posts WHERE author_id=$1
              AND moderation_status='visible' AND deleted_at IS NULL
            ORDER BY created_at DESC LIMIT 100`,[session.sub])
          galleryMedia=posts.map(post=>({
            public_id:post.public_id,url:post.media_url,type:post.media_type,
            caption:post.caption,screening_status:'passed',
            source_hat_id:null,source_title:'Showroom gallery',created_at:post.created_at,
          }))
        }
        const seen=new Set()
        const media=[...rows,...vibesMedia,...galleryMedia].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))
          .filter(asset=>{if(seen.has(asset.public_id))return false;seen.add(asset.public_id);return true})
          .slice(0,200)
        return json(res,200,{media})
      }
      if (url.searchParams.get('categories') === '1') {
        const { rows } = await query(`SELECT id, name, created_by, created_at FROM categories ORDER BY name`)
        return json(res, 200, { categories: rows })
      }

      // GET /api/hats?applied=1 — "My Applications": every hat the
      // signed-in user has applied to, with their application status.
      // Folded into this same function (Vercel Hobby's 12-function cap)
      // rather than a dedicated /api/applications endpoint.
      if (url.searchParams.get('applied') === '1') {
          if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })
        try {
          const { rows } = await query(
            `SELECT a.id as application_id, a.status, a.message, a.created_at as applied_at,
                    h.id as hat_id, h.hat_title, h.category, h.role as hat_role, h.hiring_duration,
                    h.price_type, h.rate, h.price_min, h.price_max, h.price_negotiable, h.currency,
                    h.rate_unit, h.rate_unit_custom,
                    u.id as owner_id, u.username as owner_username,
                    u.full_name as owner_full_name, u.avatar_url as owner_avatar,
                    u.role as owner_role, u.company_suffix as owner_company_suffix,
                    (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) as hat_thumbnail
             FROM applications a
             JOIN hats h ON h.id = a.hat_id
             LEFT JOIN users u ON u.id = h.user_id
             WHERE a.applicant_id = $1
             ORDER BY a.created_at DESC`,
            [session.sub],
          )
          return json(res, 200, { applications: rows })
        } catch (appErr) {
          console.error('my applications lookup failed (has patch-applications.sql been run?):', appErr)
          return json(res, 200, { applications: [] })
        }
      }

      // GET /api/hats?received_applications=1 — applications received
      // on Client Hats owned by the signed-in user. This is the owner-side
      // half of My Applications; applicant review no longer lives under My Hats.
      if (url.searchParams.get('received_applications') === '1') {
        const session = getSessionUser(req)
        if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })
        try {
          const { rows } = await query(
            `SELECT a.id as application_id, a.status, a.message, a.created_at as applied_at,
                    h.id as hat_id, h.hat_title, h.hat_name, h.category, h.hiring_duration,
                    h.price_type, h.rate, h.price_min, h.price_max, h.price_negotiable, h.currency,
                    h.rate_unit, h.rate_unit_custom,
                    u.id as applicant_id, u.username as applicant_username,
                    u.full_name as applicant_full_name, u.avatar_url as applicant_avatar,
                    u.role as applicant_role, u.company_suffix as applicant_company_suffix,
                    (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) as hat_thumbnail
             FROM applications a
             JOIN hats h ON h.id = a.hat_id
             JOIN users u ON u.id = a.applicant_id
             WHERE h.user_id = $1 AND h.role = 'client'
             ORDER BY a.created_at DESC`,
            [session.sub],
          )
          return json(res, 200, { applications: rows })
        } catch (appErr) {
          console.error('received applications lookup failed:', appErr)
          return json(res, 200, { applications: [] })
        }
      }

      // Seeking-field typeahead: GET /api/hats?suggest=1&role=talent&q=henna
      // Reuses this endpoint instead of a dedicated function (Hobby plan's
      // 12-function cap) — returns distinct hat_title values from the
      // OPPOSITE role, since that's what "seeking" suggestions draw from
      // (a client typing what they want sees phrasing talents already use,
      // and vice versa).
      if (url.searchParams.get('suggest') === '1') {
        const q = (url.searchParams.get('q') || '').trim()
        const suggestRole = role === 'talent' ? 'client' : 'talent'
        const params = [suggestRole]
        let where = `h.active = true AND h.role = $1 AND h.hat_title IS NOT NULL`
        if (q) {
          params.push(`${q}%`)
          where += ` AND h.hat_title ILIKE $2`
        }
        const { rows } = await query(
          `SELECT DISTINCT hat_title FROM hats h WHERE ${where} ORDER BY hat_title LIMIT 8`,
          params,
        )
        return json(res, 200, { suggestions: rows.map((r) => r.hat_title) })
      }

      const category = url.searchParams.get('category')
      const lga = url.searchParams.get('lga')
      const search = url.searchParams.get('search')
      const available = url.searchParams.get('available')
      const userId = url.searchParams.get('user_id')
      const isFeed = url.searchParams.get('feed') === '1'
      const rawCursor = url.searchParams.get('cursor')
      const cursor = decodeFeedCursor(rawCursor)
      if (rawCursor && !cursor) {
        return json(res, 400, { error: 'Invalid feed cursor.' })
      }
      const requestedLimit = Number(url.searchParams.get('limit'))
      const pageSize = Number.isInteger(requestedLimit) && requestedLimit > 0
        ? Math.min(50, requestedLimit)
        : (isFeed ? 24 : 100)

      const clauses = ['h.active = true']
      // Unscoped listings are feeds, including requests from older app sessions.
      // Explicit user listings retain My Hats/profile access to hidden Hats.
      if (!userId || isFeed) clauses.push('h.feed_visible = true')
      const params = []
      let i = 1

      if (userId) {
        clauses.push(`h.user_id = $${i++}`)
        params.push(userId)
      }
      if (role && (role === 'talent' || role === 'client')) {
        clauses.push(`h.role = $${i++}`)
        params.push(role)
      }
      if (category) {
        clauses.push(`h.category = $${i++}`)
        params.push(category)
      }
      if (lga) {
        clauses.push(`h.lga ILIKE $${i++}`)
        params.push(`%${lga}%`)
      }
      if (available === 'true') {
        clauses.push('h.availability = true')
      }
      if (search) {
        const supportsEngagementSearch = await hasEngagementColumns()
        const engagementSearch = supportsEngagementSearch ? ` OR h.engagement_niche ILIKE $${i}` : ''
        clauses.push(`(h.username ILIKE $${i} OR h.hat_title ILIKE $${i} OR h.hat_name ILIKE $${i} OR u.full_name ILIKE $${i}${engagementSearch} OR $${i} = ANY(h.skills))`)
        params.push(`%${search}%`)
        i++
      }
      if (cursor) {
        clauses.push(`((COALESCE(h.bookings, 0) + COALESCE(h.orbit_score, 0) + COALESCE(h.likes, 0)), h.created_at, h.id) < ($${i}, $${i + 1}::timestamptz, $${i + 2}::uuid)`)
        params.push(cursor.score, cursor.created_at, cursor.id)
        i += 3
      }

      const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
      const { rows } = await query(
        `SELECT h.*, u.avatar_url as owner_avatar, u.full_name as owner_full_name, u.role as owner_role,
                u.company_suffix as owner_company_suffix,
                ${await onlinePresenceExpression('h.user_id')} AS owner_online,
                (COALESCE(h.bookings, 0) + COALESCE(h.orbit_score, 0) + COALESCE(h.likes, 0))::int AS feed_rank_score,
                -- "N jobs" (talent hats) / "N hires" (client hats) badge — reuses
                -- the existing escrows system exactly like getHat()'s has_booked
                -- check does (see api/hats/[id].js): a released escrow is a
                -- completed engagement. Counted from the talent's or client's
                -- side depending on which role this specific hat is, and left
                -- for the frontend to label ("jobs" vs "hires") since that's
                -- presentation, not data.
                (SELECT COUNT(*)::int FROM escrows e
                   WHERE e.status = 'released'
                     AND ((h.role = 'talent' AND e.talent_id = h.user_id)
                       OR (h.role = 'client' AND e.client_id = h.user_id))
                ) AS hires
         FROM hats h
         LEFT JOIN users u ON u.id = h.user_id
         ${where}
         ORDER BY (COALESCE(h.bookings, 0) + COALESCE(h.orbit_score, 0) + COALESCE(h.likes, 0)) DESC, h.created_at DESC, h.id DESC
         LIMIT ${pageSize + 1}`,
        params,
      )
      const hasMore = rows.length > pageSize
      const pageRows = rows.slice(0, pageSize)
      const last = pageRows[pageRows.length - 1]
      const nextCursor = hasMore && last
        ? encodeFeedCursor({ score: last.feed_rank_score, created_at: last.created_at, id: last.id })
        : null
      const cleanedRows = pageRows.map(({ feed_rank_score, ...rest }) => rest)
      const vouchCounts=await associateVouchCounts(cleanedRows.map(h=>h.user_id))
      const mediaHats=await attachMedia(cleanedRows, session?.sub)
      return json(res, 200, {
        hats: mediaHats.map(h=>({...redactHatEngagement(h,{own:session?.sub===h.user_id}),associate_vouch_count:vouchCounts[h.user_id]||0})),
        nextCursor,
      })
    } catch (err) {
      console.error(err)
      return json(res, 500, { error: 'Failed to fetch hats' })
    }
  }

  if (req.method === 'POST') {
    try {
      const session = getSessionUser(req)
      if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })

      const body = await readBody(req)
      if (body.action === 'upload_sign') {
        return json(res, 200, await issueHatUploadPermit(session.sub, body))
      }
      if (body.action === 'create_category') {
        const name = (body.name || '').trim()
        if (!name || name.length < 2) {
          return json(res, 400, { error: 'Category name required (min 2 chars)' })
        }
        const { rows } = await query(
          `INSERT INTO categories (name, created_by) VALUES ($1, $2)
           ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
           RETURNING *`,
          [name, session.sub],
        )
        return json(res, 201, { category: rows[0] })
      }

      // Username always comes from the signed-in account — never re-asked on hat create
      const { rows: userRows } = await query(
        `SELECT id, username, full_name, role FROM users WHERE id = $1`,
        [session.sub],
      )
      if (!userRows[0]) return json(res, 401, { error: 'User not found' })
      const accountUsername = userRows[0].username

      // The hat's role comes from the authenticated account, never from the
      // browser. `body.role` is only honoured for dual accounts (which may
      // post either kind); talent/client accounts can't post the other kind.
      const roleResult = resolveHatRole(userRows[0].role, body.role)
      if (!roleResult.ok) return json(res, roleResult.status, { error: roleResult.error })
      const role = roleResult.role

      const {
        hat_title,
        hat_name,
        verified_name,
        category,
        skills = [],
        hat_type = 'Freelance',
        hiring_duration,
        delivery_mode,
        country,
        country_flag,
        currency = 'NGN',
        lga,
        motto,
        job_requirements,
        media = [],
        availability = true,
        available_days,
        available_from,
        available_to,
      } = body

      const engagement = normalizeEngagementPayload(body, { role })
      if (!engagement.ok) return json(res, 400, { error: engagement.error })

      const title = String(hat_title || engagement.value.engagement_niche || '').trim()
      if (!title || !category) {
        return json(res, 400, { error: 'A seeking title and category are required.' })
      }
      if (title.length > HAT_TITLE_MAX) {
        return json(res, 400, { error: `Title must be ${HAT_TITLE_MAX} characters or fewer.` })
      }
      const name = String(hat_name ?? '').trim()
      if (!name) {
        return json(res, 400, { error: 'A name for this listing is required.' })
      }
      if (name.length > HAT_NAME_MAX) {
        return json(res, 400, { error: `Name must be ${HAT_NAME_MAX} characters or fewer.` })
      }
      if (motto && String(motto).length > HAT_DESCRIPTION_MAX) {
        return json(res, 400, { error: `Description must be ${HAT_DESCRIPTION_MAX} characters or fewer.` })
      }
      if (job_requirements != null && (typeof job_requirements !== 'string' || job_requirements.length > 3000)) {
        return json(res,400,{error:'Hat details must be 3,000 characters or fewer.'})
      }
      if (!HAT_TYPES.includes(hat_type)) {
        return json(res, 400, { error: 'Invalid hat type.' })
      }
      if (delivery_mode && !DELIVERY_MODES.includes(delivery_mode)) {
        return json(res, 400, { error: 'Invalid delivery mode.' })
      }
      if (requiresMediaForEngagement(role, engagement.value.engagement_type) && (!media || media.length === 0)) {
        return json(res, 400, { error: `Portfolio media is required for ${engagement.value.engagement_type} Talent Hats.` })
      }
      if (role === 'talent') {
        const issue = showroomTextIssue({ title: [title, name].join(' '), motto: [motto,job_requirements].filter(Boolean).join('\n'), media })
        if (issue) return json(res, 422, { error: issue, code: 'SHOWROOM_TEXT_REJECTED' })
      }

      const pricing = normalizePricing(body, { engagementType: engagement.value.engagement_type })
      if (!pricing.ok) return json(res, 400, { error: pricing.error })
      if (body.feed_visible !== undefined && typeof body.feed_visible !== 'boolean') {
        return json(res, 400, { error: 'feed_visible must be true or false.' })
      }
      const feedVisible = body.feed_visible === true
      if (feedVisible && pricing.fields.price_type === 'range' && body.negotiation_fee_confirmed !== true) {
        return json(res, 409, {
          error: 'A negotiation fee applies. Confirm before showing this Hat in the feed.',
          code: 'NEGOTIATION_FEE_CONFIRMATION_REQUIRED',
        })
      }
      const duration = normalizeHiringDuration(hiring_duration, role, null, hat_type)
      if (!duration.ok) return json(res, 400, { error: duration.error })
      const days = normalizeAvailableDays(available_days)
      if (!days.ok) return json(res, 400, { error: days.error })

      const verified = isVerifiedName(verified_name)
      const skillList = Array.isArray(skills) ? skills : []
      const orbitScore = computeOrbitScore({
        mediaCount: media.length,
        isVerified: verified,
        skillsCount: skillList.length,
        hasMotto: Boolean(motto && String(motto).trim()),
        hasPrice: pricing.fields.price_type === 'fixed' ? pricing.fields.rate > 0 : pricing.fields.price_min > 0,
        availability,
        bookings: 0,
        likes: 0,
        rating: 0,
      })

      // Cloudinary is checked BEFORE creating a Hat. Within enforcement mode,
      // arbitrary browser-supplied URLs are not accepted as portfolio media.
      const verifiedPermits = await verifyNewHatMedia(session.sub, media)
      const screeningStatus = await newMediaScreeningStatus()
      const supportsEngagement = await hasEngagementColumns()
      const client = await getClient()
      let hat
      try {
        await client.query('BEGIN')
        // Deploy-safe sequencing: until Admin installs the new ledger,
        // keep legacy Hat creation operational. Once present, the quota
        // enforcement becomes mandatory and transactional.
        if(await verifiedMilestonesReady(client))await enforceHatAllowance(client,session.sub)
      const insertColumns = [
        'user_id', 'hat_title', 'hat_name', 'username', 'verified_name', 'is_verified', 'category', 'skills',
        'hat_type', 'hiring_duration', 'delivery_mode', 'country', 'country_flag', 'currency', 'lga', 'motto',
        'price_type', 'price_min', 'price_max', 'price_negotiable', 'rate', 'rate_unit', 'rate_unit_custom',
        'role', 'availability', 'available_days', 'available_from', 'available_to', 'orbit_score', 'feed_visible', 'job_requirements',
        ...(supportsEngagement ? ['engagement_status', 'engagement_type', 'engagement_niche', 'engagement_fields'] : []),
      ]
      const insertValues = [
        session.sub,
        title,
        name,
        accountUsername,
        verified_name || null,
        verified,
        category,
        skillList,
        hat_type,
        duration.value,
        delivery_mode || null,
        country || null,
        country_flag || null,
        currency,
        lga || null,
        motto || null,
        pricing.fields.price_type,
        pricing.fields.price_min,
        pricing.fields.price_max,
        pricing.fields.price_negotiable,
        pricing.fields.rate,
        pricing.fields.rate_unit,
        pricing.fields.rate_unit_custom,
        role,
        availability,
        days.days,
        available_from || null,
        available_to || null,
        orbitScore,
        feedVisible,
        job_requirements?.trim() || null,
        ...(supportsEngagement ? [
          engagement.value.engagement_status,
          engagement.value.engagement_type,
          engagement.value.engagement_niche,
          JSON.stringify(engagement.value.engagement_fields),
        ] : []),
      ]
      const placeholders = insertValues.map((_, idx) =>
        supportsEngagement && idx === insertValues.length - 1 ? `$${idx + 1}::jsonb` : `$${idx + 1}`,
      )
      const { rows } = await client.query(
        `INSERT INTO hats (${insertColumns.join(', ')})
        VALUES (${placeholders.join(',')})
        RETURNING *`,
        insertValues,
      )
      hat = rows[0]
      await claimHatMediaPermits(client, session.sub, hat.id, verifiedPermits)
      for (const m of media) {
        if (!m.url || !m.public_id) continue
        await client.query(
          `INSERT INTO hat_media (hat_id, url, public_id, type, caption, screening_status) VALUES ($1,$2,$3,$4,$5,$6)`,
          [hat.id, m.url, m.public_id, m.type || 'image', m.caption || null, screeningStatus],
        )
      }

      await awardPublishedShowcase(client,hat.id)
      await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally { client.release() }
      const withMedia = await attachMedia([hat], session.sub)
      return json(res, 201, { hat: withMedia[0] })
    } catch (err) {
      console.error(err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to create hat', ...(err.code?{code:err.code}:{}) })
    }
  }

  return methodNotAllowed(res, ['GET', 'POST'])
}
