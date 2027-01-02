import { query } from '../_lib/db.js'
import { redactHatEngagement } from '../_lib/engagementPrivacy.js'
import { getGoldTop12 } from '../_lib/workPassTop12.js'
import { getShowroomLikers } from '../_lib/showroomLikers.js'
import { associateVouchCounts } from '../_lib/associates.js'
import { galleryFeed, galleryPost, galleryMine, signGalleryUpload, publishGallery, galleryAction } from '../_lib/showroomGallery.js'
import { getSessionUser } from '../_lib/auth.js'
import { json, methodNotAllowed, readBody } from '../_lib/http.js'
import { reportShowroomHat } from '../_lib/showroomReports.js'
import { myShowroomModeration, submitShowroomAppeal } from '../_lib/showroomAppeals.js'
import {discoveryAction,myDiscoveryCases,saveTalentHat,savedTalentHatStatus} from '../_lib/qualifiedDiscovery.js'
import { getHatPresentationMap } from '../_lib/hatPresentation.js'
import {guestDiscovery} from '../_lib/guestDiscovery.js'
import { getHomeFeed, getShowroomCascadeDirectory, getShowroomCreatorHeader } from '../_lib/homeFeed.js'
import { createHomePost, deleteHomePost, getHomePostById, listHomePosts } from '../_lib/homePosts.js'
import { authorizedScreeningWorker, screenQueuedMedia } from '../_lib/showroomMediaScreening.js'
import {
  SHOWROOM_SQL_CONTACT_PATTERN,
  decodeShowroomCursor,
  encodeShowroomCursor,
} from '../_lib/showroomEligibility.js'
import {
  deleteSubscriberNiche,
  getHomeSubscriberGallery,
  getMyHomeIdentitySettings,
  getPublicSubscriberNiches,
  recalculateTrendingNiches,
  saveHomeCardMedia,
  toggleClientIdentity,
  trackNicheEvent,
  upsertSubscriberNiche,
} from '../_lib/homeSubscriberGallery.js'

const VIEWS = new Set(['for_you', 'trending', 'new', 'near'])
const PAGE_SIZE = 24
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const missingMigration = () => Object.assign(new Error('Apply the Showroom owner removal migration in Admin before using this action.'), {status:503})

export default async function handler(req, res) {
  if (req.method === 'POST') {
    try {
      const session = getSessionUser(req)
      const body = await readBody(req)
      if (body?.action === 'niche_track_event') {
        return json(res, 200, await trackNicheEvent(session?.sub || null, body))
      }
      if (!session?.sub) return json(res, 401, { error: 'Sign in to report a listing.' })
      if (body?.action === 'home_cover_save') return json(res, 200, await saveHomeCardMedia(session.sub, body))
      if (body?.action === 'home_identity_toggle_client') return json(res, 200, await toggleClientIdentity(session.sub, body))
      if (body?.action === 'niche_upsert') return json(res, 200, await upsertSubscriberNiche(session.sub, body))
      if (body?.action === 'niche_delete') return json(res, 200, await deleteSubscriberNiche(session.sub, body.niche_id || body.id))
      if (body?.action === 'home_recalculate_trending') return json(res, 200, await recalculateTrendingNiches(session.sub))
      if (body?.action === 'home_post_create') return json(res, 201, await createHomePost(session.sub, body))
      if (body?.action === 'home_post_delete') return json(res, 200, await deleteHomePost(session.sub, body.post_id))
      if (body?.action === 'save_hat') return json(res,200,await saveTalentHat(session.sub,body))
      if (String(body?.action||'').startsWith('discovery_')) return json(res,200,await discoveryAction(session.sub,body))
      if (body?.action === 'gallery_sign') return json(res,200,await signGalleryUpload(session.sub,body))
      if (body?.action === 'gallery_publish') return json(res,201,await publishGallery(session.sub,body))
      if (['delete_gallery','like_gallery','report_gallery','view_gallery'].includes(body?.action))
        return json(res,200,await galleryAction(session.sub,body))
      if (body?.action === 'remove_own' || body?.action === 'restore_own') {
        if (!UUID_RE.test(String(body.hat_id || ''))) return json(res, 400, { error: 'Invalid Showroom post.' })
        const {rows: storage} = await query("SELECT to_regclass('showroom_hidden_hats') AS name")
        if (!storage[0]?.name) throw missingMigration()
        if (body.action === 'remove_own') {
          const {rows} = await query(`INSERT INTO showroom_hidden_hats(hat_id,hidden_by)
            SELECT h.id,$2 FROM hats h WHERE h.id=$1 AND h.user_id=$2
            ON CONFLICT (hat_id) DO UPDATE SET hidden_by=$2, hidden_at=NOW()
            RETURNING hat_id`, [body.hat_id,session.sub])
          if (!rows.length) return json(res,403,{error:'Only the owner can remove a Showroom post.'})
          return json(res,200,{removed:true})
        }
        const {rows: owned} = await query('SELECT 1 FROM hats WHERE id=$1 AND user_id=$2', [body.hat_id,session.sub])
        if (!owned.length) return json(res,403,{error:'Only the owner can restore a Showroom post.'})
        await query('DELETE FROM showroom_hidden_hats WHERE hat_id=$1',[body.hat_id])
        return json(res,200,{restored:true})
      }
      if (body?.action === 'report') return json(res, 200, await reportShowroomHat(session.sub, body.hat_id, body.reason))
      if (body?.action === 'appeal') return json(res, 201, await submitShowroomAppeal(session.sub, body.hat_id, body.explanation))
      return json(res, 400, { error: 'Unknown Showroom action.' })
    } catch (error) {
      if (!error.status) console.error('Showroom report failed:', error)
      return json(res, error.status || 500, { error: error.status ? error.message : 'Could not submit the report.' })
    }
  }
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET', 'POST'])
  res.setHeader('Cache-Control', 'private, no-store')

  try {
    const url = new URL(req.url, `http://${req.headers.host}`)
    // A signed background worker shares this existing serverless endpoint.
    if (url.searchParams.get('worker') === '1') {
      if (!(await authorizedScreeningWorker(req.headers.authorization))) return json(res, 401, { error: 'Unauthorized worker.' })
      return json(res, 200, await screenQueuedMedia())
    }
    const session = getSessionUser(req)
    if(url.searchParams.get('action')==='guest_discovery'){
      // Deliberately public, read-only and field-allowlisted. Do not invoke
      // view recording or the verified Discovery reward engine here.
      return json(res,200,await guestDiscovery(Object.fromEntries(url.searchParams)))
    }
    if(url.searchParams.get('action')==='home_cards' || url.searchParams.get('action')==='home_subscribers'){
      return json(res,200,await getHomeSubscriberGallery({
        userId: session?.sub || null,
        identity: url.searchParams.get('identity') || 'all',
        engagement: url.searchParams.get('engagement') || '',
        search: url.searchParams.get('search') || '',
        cursor: url.searchParams.get('cursor') || null,
        limit: url.searchParams.get('limit') || 24,
      }))
    }
    if(url.searchParams.get('action')==='home_identity_me'){
      if(!session?.sub) return json(res,401,{error:'Sign in to manage your Home Card.'})
      return json(res,200,await getMyHomeIdentitySettings(session.sub))
    }
    if(url.searchParams.get('action')==='subscriber_niches'){
      return json(res,200,await getPublicSubscriberNiches(url.searchParams.get('username') || ''))
    }
    if(url.searchParams.get('action')==='home_feed'){
      return json(res,200,await getHomeFeed({
        userId: session?.sub || null,
        engagement: url.searchParams.get('engagement') || '',
        search: url.searchParams.get('search') || '',
        cursor: url.searchParams.get('cursor') || null,
        limit: url.searchParams.get('limit') || 24,
      }))
    }
    if(url.searchParams.get('action')==='home_posts'){
      return json(res,200,{
        posts: await listHomePosts({
          authorId: url.searchParams.get('author_id') || null,
          creatorUsername: url.searchParams.get('username') || '',
          search: url.searchParams.get('search') || '',
          limit: url.searchParams.get('limit') || 30,
          offset: url.searchParams.get('offset') || 0,
        }),
      })
    }
    if(url.searchParams.get('action')==='home_post'){
      const post = await getHomePostById(url.searchParams.get('id'))
      if (!post) return json(res, 404, { error: 'Home post not found.' })
      return json(res, 200, { post })
    }
    if(url.searchParams.get('action')==='cascade_directory'){
      return json(res,200,await getShowroomCascadeDirectory({
        search: url.searchParams.get('search') || '',
        cursor: url.searchParams.get('cursor') || null,
        limit: url.searchParams.get('limit') || 24,
      }))
    }
    if(url.searchParams.get('action')==='saved_hat'){
      if(!session?.sub)return json(res,401,{error:'Sign in to view your saved Hats.'})
      return json(res,200,await savedTalentHatStatus(session.sub,url.searchParams.get('hat_id')))
    }
    if(url.searchParams.get('action')==='discovery_cases'){
      if(!session?.sub)return json(res,401,{error:'Sign in to review your Discovery cases.'})
      return json(res,200,await myDiscoveryCases(session.sub))
    }
    if (url.searchParams.get('action') === 'likers') {
      if (!session?.sub) return json(res,401,{error:'Sign in to view likes on your posts.'})
      return json(res,200,await getShowroomLikers(session.sub,{
        postId:url.searchParams.get('post_id'),
        kind:url.searchParams.get('kind'),
        page:url.searchParams.get('page')||0,
      }))
    }
    if (url.searchParams.get('view') === 'top12') return json(res,200,await getGoldTop12(session?.sub))
    if (url.searchParams.get('action') === 'my_moderation') {
      if (!session?.sub) return json(res, 401, { error: 'Sign in to see your moderation status.' })
      return json(res, 200, await myShowroomModeration(session.sub))
    }
    if (url.searchParams.get('action') === 'gallery_post')
      return json(res,200,await galleryPost(session?.sub,url.searchParams.get('post_id')))
    if (url.searchParams.get('action') === 'gallery_feed')
      return json(res,200,await galleryFeed(session?.sub,url))
    if (url.searchParams.get('action') === 'gallery_mine') {
      if(!session?.sub) return json(res,401,{error:'Sign in to view your posts.'})
      return json(res,200,await galleryMine(session.sub))
    }
    const {rows: hiddenStorage} = await query(`SELECT
      to_regclass('showroom_hidden_hats') AS name,
      to_regclass('hat_presentation') AS hp_name,
      to_regclass('showroom_review_state') AS review_name,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'hat_media' AND column_name = 'screening_status'
      ) AS has_screening_status,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'company_suffix'
      ) AS has_company_suffix,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'hats' AND column_name = 'engagement_niche'
      ) AS has_engagement_niche`)
    const schema = hiddenStorage[0] || {}
    const hasHiddenStorage = Boolean(schema.name)
    const hasHatPresentation = Boolean(schema.hp_name)
    const hasReviewState = Boolean(schema.review_name)
    const hasScreeningStatus = Boolean(schema.has_screening_status)
    const hasCompanySuffix = Boolean(schema.has_company_suffix)
    const hasEngagementNiche = Boolean(schema.has_engagement_niche)
    if (url.searchParams.get('action') === 'my_hidden') {
      if (!session?.sub) return json(res,401,{error:'Unauthorized'})
      if (!hasHiddenStorage) return json(res,200,{hatIds:[]})
      const {rows} = await query(`SELECT sh.hat_id FROM showroom_hidden_hats sh
        JOIN hats h ON h.id=sh.hat_id WHERE h.user_id=$1 ORDER BY sh.hidden_at DESC`,[session.sub])
      return json(res,200,{hatIds:rows.map(row=>row.hat_id)})
    }
    if (url.searchParams.get('action') === 'visibility') {
      const id = url.searchParams.get('hat_id')
      if (!UUID_RE.test(String(id || ''))) return json(res,400,{error:'Invalid Showroom post.'})
      if (!hasHiddenStorage) return json(res,200,{hidden:false})
      const {rows} = await query('SELECT 1 FROM showroom_hidden_hats WHERE hat_id=$1',[id])
      return json(res,200,{hidden:rows.length>0})
    }
    const view = url.searchParams.get('view') || 'for_you'
    if (!VIEWS.has(view)) return json(res, 400, { error: 'Unknown Showroom view.' })
    const category = String(url.searchParams.get('category') || '').trim().slice(0, 80)
    const search = String(url.searchParams.get('search') || '').trim().slice(0, 100)
    const creatorParam = String(url.searchParams.get('creator') || '').trim().replace(/^[@^]+/, '').slice(0, 80)
    const creatorProfile = creatorParam ? await getShowroomCreatorHeader(creatorParam) : null
    if (creatorParam && !creatorProfile) {
      const { rows: categories } = await query('SELECT id, name FROM categories ORDER BY name')
      return json(res, 200, {
        hats: [],
        categories,
        galleryPosts: [],
        galleryNextCursor: null,
        homePosts: [],
        view,
        creatorProfile: null,
        nearbyAvailable: true,
        nextCursor: null,
      })
    }
    const cursor = decodeShowroomCursor(url.searchParams.get('cursor'))

    // Location is scoped to the signed-in user; the browser cannot request
    // somebody else's LGA merely by supplying a query-string parameter.
    let nearLga = null
    if (view === 'near' && session?.sub) {
      const { rows } = await query('SELECT lga FROM users WHERE id = $1', [session.sub])
      nearLga = String(rows[0]?.lga || '').trim() || null
    }

    const params = [
      category || null,
      search || null,
      view === 'near' ? nearLga : null,
      cursor?.score ?? null,
      cursor?.date ?? null,
      cursor?.id ?? null,
      view,
      SHOWROOM_SQL_CONTACT_PATTERN,
      PAGE_SIZE + 1,
      creatorProfile?.id || null,
    ]

    // Server-side eligibility: only active talent Hats with media and no
    // obvious off-platform contact instructions in their visible text.
    // This is a first-pass text gate, not an OCR/content safety classifier.
    // Keyset pagination avoids increasing OFFSET scans as the feed grows.
    const { rows: candidates } = await query(
      `WITH eligible AS (
         SELECT h.*, u.avatar_url AS owner_avatar, u.full_name AS owner_full_name,
                u.role AS owner_role,
                ${hasCompanySuffix ? 'u.company_suffix' : 'NULL::text'} AS owner_company_suffix,
                CASE WHEN $7 = 'new' THEN 0
                  WHEN $7 = 'trending' THEN
                    (LEAST(GREATEST(COALESCE(h.likes, 0), 0), 10000) * 5
                     + LEAST(GREATEST(COALESCE(h.views, 0), 0), 100000) / 10
                     + LEAST(GREATEST(COALESCE(h.bookings, 0), 0), 1000) * 15
                     + CASE WHEN h.created_at > NOW() - interval '7 days' THEN 50 ELSE 0 END)
                  ELSE
                    (COALESCE(h.orbit_score, 0)
                     + LEAST(GREATEST(COALESCE(h.likes, 0), 0), 10000) * 3
                     + LEAST(GREATEST(COALESCE(h.bookings, 0), 0), 1000) * 20
                     + CASE WHEN h.created_at > NOW() - interval '14 days' THEN 35 ELSE 0 END)
                END::int AS rank_score
         FROM hats h
         JOIN users u ON u.id = h.user_id
         WHERE h.active = true AND h.role = 'talent'
           AND EXISTS (SELECT 1 FROM hat_media m WHERE m.hat_id = h.id)
           ${hasHiddenStorage ? 'AND NOT EXISTS (SELECT 1 FROM showroom_hidden_hats hidden WHERE hidden.hat_id=h.id)' : ''}
           ${hasScreeningStatus ? `AND NOT EXISTS (
             SELECT 1 FROM hat_media scanned WHERE scanned.hat_id = h.id
               AND scanned.screening_status IN ('pending', 'processing', 'held', 'rejected')
           )` : ''}
           -- Flagged posts are paused from discovery pending exceptional review,
           -- but existing Hats/deals remain intact and can be appealed.
           ${hasReviewState ? `AND NOT EXISTS (
             SELECT 1 FROM showroom_review_state s
             WHERE s.hat_id = h.id AND s.status IN ('flagged', 'restricted')
           )` : ''}
           AND NOT (COALESCE(h.hat_title, '') || ' ' || COALESCE(h.hat_name, '') || ' ' || COALESCE(h.motto, '') ~* $8)
           AND NOT EXISTS (
             SELECT 1 FROM hat_media m
             WHERE m.hat_id = h.id AND COALESCE(m.caption, '') ~* $8
           )
           AND ($1::text IS NULL OR h.category = $1)
           AND ($2::text IS NULL OR h.hat_title ILIKE '%' || $2 || '%'
             OR COALESCE(h.hat_name, '') ILIKE '%' || $2 || '%'
             ${hasEngagementNiche ? "OR COALESCE(h.engagement_niche, '') ILIKE '%' || $2 || '%'" : ''}
             OR h.username ILIKE '%' || $2 || '%'
             OR COALESCE(u.full_name, '') ILIKE '%' || $2 || '%'
             OR h.category ILIKE '%' || $2 || '%'
             ${hasHatPresentation ? "OR EXISTS (SELECT 1 FROM hat_presentation hp WHERE hp.hat_id = h.id AND COALESCE(hp.card_purpose, '') ILIKE '%' || $2 || '%')" : ''})
           AND ($7 <> 'near' OR ($3::text IS NOT NULL AND LOWER(COALESCE(NULLIF(h.lga, ''), u.lga, '')) = LOWER($3)))
           AND ($10::uuid IS NULL OR h.user_id = $10::uuid)
       )
       SELECT * FROM eligible
       WHERE ($4::int IS NULL OR (rank_score, created_at, id) < ($4::int, $5::timestamptz, $6::uuid))
       ORDER BY rank_score DESC, created_at DESC, id DESC
       LIMIT $9`,
      params,
    )

    const hats = candidates.slice(0, PAGE_SIZE)
    const ids = hats.map((h) => h.id)
    const presentations = await getHatPresentationMap(ids)
    const mediaByHat = {}
    if (ids.length) {
      const { rows: media } = await query(
        `SELECT id, hat_id, url, public_id, type, caption, ${hasScreeningStatus ? 'screening_status' : "'legacy'::text AS screening_status"}
         FROM hat_media WHERE hat_id = ANY($1::uuid[]) ORDER BY created_at, id`,
        [ids],
      )
      for (const m of media) {
        if (!mediaByHat[m.hat_id]) mediaByHat[m.hat_id] = []
        mediaByHat[m.hat_id].push(m)
      }
    }
    let liked = new Set()
    if (session?.sub && ids.length) {
      try {
        const { rows } = await query('SELECT hat_id FROM hat_likes WHERE user_id = $1 AND hat_id = ANY($2::uuid[])', [session.sub, ids])
        liked = new Set(rows.map((row) => row.hat_id))
      } catch (error) {
        console.error('Showroom likes lookup failed:', error)
      }
    }

    const gallery = cursor
      ? {posts:[],nextCursor:null}
      : await galleryFeed(session?.sub,url).catch((error) => {
          console.error('Showroom gallery lookup failed:', error)
          return {posts:[],nextCursor:null}
        })
    const homePosts = (!cursor && view !== 'top12' && !category)
      ? await listHomePosts({
          creatorUsername: creatorParam || '',
          search,
          limit: 12,
        }).catch(() => [])
      : []
    const vouchCounts = await associateVouchCounts([...hats.map(h=>h.user_id),...(gallery.posts||[]).map(p=>p.user_id)]).catch(() => ({}))
    const { rows: categories } = await query('SELECT id, name FROM categories ORDER BY name').catch(() => ({ rows: [] }))
    return json(res, 200, {
      hats: hats.map((h, index) => ({
        ...redactHatEngagement(h),
        associate_vouch_count:vouchCounts[h.user_id]||0,
        media: mediaByHat[h.id] || [],
        bento_accent: presentations[h.id]?.accent || 'electric',
        showroom_template: presentations[h.id]?.template || 'minimal',
        card_purpose: presentations[h.id]?.card_purpose || null,
        liked_by_me: liked.has(h.id),
        isHost: !cursor && index === 0 && view === 'for_you',
      })),
      categories,
      galleryPosts: (gallery.posts||[]).map(post=>({...post,associate_vouch_count:vouchCounts[post.user_id]||0})),
      galleryNextCursor: gallery.nextCursor,
      homePosts,
      view,
      creatorProfile,
      nearbyAvailable: view !== 'near' || Boolean(nearLga),
      nextCursor: candidates.length > PAGE_SIZE
        ? encodeShowroomCursor({
            score: hats[hats.length - 1].rank_score,
            created_at: hats[hats.length - 1].created_at,
            id: hats[hats.length - 1].id,
          })
        : null,
    })
  } catch (err) {
    if (!err.status) console.error('showroom discovery error:', err)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to load showroom' })
  }
}
