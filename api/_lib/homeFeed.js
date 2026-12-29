import { query } from './db.js'
import { ENGAGEMENT_TYPES, normalizeEngagementType } from '../../shared/engagementTypes.js'
import { classifyVibeEngagement, normalizeHomeEngagementFilter } from '../../shared/engagementClassifier.js'
import { HOME_RANKING_CONFIG, computeHomeRankScore } from '../../shared/homeRanking.js'
import { SHOWROOM_SQL_CONTACT_PATTERN } from './showroomEligibility.js'
import { ensureHomePostsTable, toPublicHomePost } from './homePosts.js'

const DEFAULT_LIMIT = 24
const MAX_LIMIT = 48
const MAX_OFFSET = 5000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const cleanUsername = (value) => String(value || '').trim().replace(/^[@^]+/, '')

function safeOffset(cursor) {
  const n = Number.parseInt(String(cursor || '0'), 10)
  if (!Number.isSafeInteger(n) || n < 0) return 0
  return Math.min(MAX_OFFSET, n)
}

function safeLimit(limit, fallback = DEFAULT_LIMIT) {
  const n = Number.parseInt(String(limit || fallback), 10)
  if (!Number.isSafeInteger(n) || n < 1) return fallback
  return Math.min(MAX_LIMIT, n)
}

function canonicalEngagement(raw) {
  const direct = normalizeHomeEngagementFilter(raw)
  if (direct) return direct
  const mapped = normalizeEngagementType(raw)
  if (ENGAGEMENT_TYPES.includes(mapped)) return mapped
  return 'Exhibition / Showcase'
}

async function inspectSchema() {
  const { rows } = await query(`
    SELECT
      to_regclass('showroom_hidden_hats') IS NOT NULL AS has_hidden_hats,
      to_regclass('showroom_review_state') IS NOT NULL AS has_review_state,
      to_regclass('showroom_gallery_posts') IS NOT NULL AS has_gallery,
      to_regclass('vibes_posts') IS NOT NULL AS has_vibes,
      to_regclass('account_paid_plans') IS NOT NULL AS has_paid_plans,
      to_regclass('hat_presentation') IS NOT NULL AS has_hat_presentation,
      to_regclass('home_posts') IS NOT NULL AS has_home_posts,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'vibes_posts' AND column_name = 'auto_engagement_type'
      ) AS has_vibes_auto_type,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'hat_media' AND column_name = 'screening_status'
      ) AS has_screening_status,
      EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'hats' AND column_name = 'engagement_niche'
      ) AS has_engagement_niche
  `)
  return rows[0] || {}
}

async function loadViewerContext(userId) {
  if (!userId || !UUID_RE.test(String(userId))) return {}
  try {
    const { rows } = await query(
      `SELECT u.lga, u.country,
         (SELECT h.category FROM hats h WHERE h.user_id = u.id AND h.active = true ORDER BY h.created_at DESC LIMIT 1) AS niche
       FROM users u WHERE u.id = $1`,
      [userId],
    )
    return rows[0] || {}
  } catch {
    return {}
  }
}

async function loadPaidUserSet(userIds, hasPaidPlans) {
  if (!hasPaidPlans || !userIds.length) return new Set()
  try {
    const { rows } = await query(
      `SELECT DISTINCT user_id FROM account_paid_plans
       WHERE user_id = ANY($1::uuid[])
         AND expires_at > NOW()
         AND COALESCE(plan_code, 'free') <> 'free'`,
      [userIds],
    )
    return new Set(rows.map((row) => String(row.user_id)))
  } catch {
    return new Set()
  }
}

export async function getHomeFeed({ userId = null, engagement = '', search = '', cursor = null, limit = DEFAULT_LIMIT } = {}) {
  await ensureHomePostsTable()
  const schema = await inspectSchema()
  const viewer = await loadViewerContext(userId)
  const filterType = normalizeHomeEngagementFilter(engagement)
  const searchTerm = String(search || '').trim().slice(0, 100).toLowerCase()
  const normalizedSearch = cleanUsername(searchTerm)
  const offset = safeOffset(cursor)
  const pageSize = safeLimit(limit)
  const poolLimit = 220

  const queries = []

  // 1. Hats (both Showroom talent showcases & Bentofield commercial listings)
  queries.push(
    query(
      `SELECT h.id, h.user_id, h.role, h.username, h.hat_title, h.hat_name,
              h.engagement_type, ${schema.has_engagement_niche ? 'h.engagement_niche' : 'NULL::text AS engagement_niche'}, h.category, h.feed_visible,
              COALESCE(h.orbit_score, 0)::int AS orbit_score,
              COALESCE(NULLIF(h.lga, ''), u.lga, '') AS lga,
              COALESCE(NULLIF(h.country, ''), u.country, '') AS country,
              h.created_at,
              u.full_name AS owner_full_name,
              u.avatar_url AS owner_avatar,
              ${schema.has_hat_presentation ? 'hp.card_purpose' : 'NULL::text AS card_purpose'},
              m.id AS media_id, m.url AS media_url, m.type AS media_type, m.caption AS media_caption
       FROM hats h
       JOIN users u ON u.id = h.user_id
       ${schema.has_hat_presentation ? 'LEFT JOIN hat_presentation hp ON hp.hat_id = h.id' : ''}
       LEFT JOIN LATERAL (
         SELECT id, url, type, caption
         FROM hat_media hm
         WHERE hm.hat_id = h.id
           ${schema.has_screening_status ? "AND COALESCE(hm.screening_status, 'legacy') NOT IN ('pending', 'processing', 'held', 'rejected')" : ''}
         ORDER BY hm.created_at ASC, hm.id ASC
         LIMIT 1
       ) m ON TRUE
       WHERE h.active = true
         AND m.url IS NOT NULL
         ${schema.has_hidden_hats ? 'AND NOT EXISTS (SELECT 1 FROM showroom_hidden_hats hidden WHERE hidden.hat_id = h.id)' : ''}
         ${schema.has_review_state ? "AND NOT EXISTS (SELECT 1 FROM showroom_review_state s WHERE s.hat_id = h.id AND s.status IN ('flagged', 'restricted'))" : ''}
         AND NOT (COALESCE(h.hat_title, '') || ' ' || COALESCE(h.hat_name, '') || ' ' || COALESCE(h.motto, '') ~* $1)
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT $2`,
      [SHOWROOM_SQL_CONTACT_PATTERN, poolLimit],
    )
      .then((res) => res.rows)
      .catch((err) => {
        console.error('homeFeed hats query error:', err.message)
        return []
      }),
  )

  // 2. Standalone Showroom entertainment gallery posts
  queries.push(
    schema.has_gallery
      ? query(
          `SELECT p.id, p.author_id AS user_id, p.media_url, p.media_type, p.caption, p.created_at,
                  u.username, u.full_name AS owner_full_name, u.avatar_url AS owner_avatar,
                  COALESCE(u.lga, '') AS lga, COALESCE(u.country, '') AS country,
                  COALESCE((SELECT MAX(h.orbit_score) FROM hats h WHERE h.user_id = p.author_id AND h.active = true), 0)::int AS orbit_score
           FROM showroom_gallery_posts p
           JOIN users u ON u.id = p.author_id
           WHERE p.moderation_status = 'visible' AND p.deleted_at IS NULL
           ORDER BY p.created_at DESC, p.id DESC
           LIMIT $1`,
          [poolLimit],
        )
          .then((res) => res.rows)
          .catch((err) => {
            console.error('homeFeed gallery query error:', err.message)
            return []
          })
      : Promise.resolve([]),
  )

  // 3. Hits & Vibes community posts (automatically classified into the 11 types)
  queries.push(
    schema.has_vibes
      ? query(
          `SELECT p.id, p.author_id AS user_id, p.body, p.media, p.created_at,
                  ${schema.has_vibes_auto_type ? 'p.auto_engagement_type' : 'NULL::text AS auto_engagement_type'},
                  u.username, u.full_name AS owner_full_name, u.avatar_url AS owner_avatar,
                  COALESCE(u.lga, '') AS lga, COALESCE(u.country, '') AS country,
                  COALESCE((SELECT MAX(h.orbit_score) FROM hats h WHERE h.user_id = p.author_id AND h.active = true), 0)::int AS orbit_score
           FROM vibes_posts p
           JOIN users u ON u.id = p.author_id
           WHERE p.moderation_status = 'visible' AND p.deleted_at IS NULL
           ORDER BY p.created_at DESC, p.id DESC
           LIMIT $1`,
          [poolLimit],
        )
          .then((res) => res.rows)
          .catch((err) => {
            console.error('homeFeed vibes query error:', err.message)
            return []
          })
      : Promise.resolve([]),
  )

  // 4. Dedicated subscriber- and niche-prominent Home posts ("Talented <Niche>")
  queries.push(
    schema.has_home_posts
      ? query(
          `SELECT p.*, u.username, u.full_name, u.avatar_url,
                  COALESCE(u.lga, '') AS lga, COALESCE(u.country, '') AS country,
                  COALESCE((SELECT MAX(h.orbit_score) FROM hats h WHERE h.user_id = p.author_id AND h.active = true), 0)::int AS orbit_score
           FROM home_posts p
           JOIN users u ON u.id = p.author_id
           WHERE p.deleted_at IS NULL
           ORDER BY p.created_at DESC, p.id DESC
           LIMIT $1`,
          [poolLimit],
        )
          .then((res) => res.rows)
          .catch((err) => {
            console.error('homeFeed home_posts query error:', err.message)
            return []
          })
      : Promise.resolve([]),
  )

  const [hatRows, galleryRows, vibeRows, homePostRows] = await Promise.all(queries)

  const allUserIds = [
    ...new Set(
      [...hatRows, ...galleryRows, ...vibeRows, ...homePostRows.map((r) => ({ user_id: r.author_id }))]
        .map((row) => row.user_id)
        .filter((id) => id && UUID_RE.test(String(id))),
    ),
  ]
  const paidUsers = await loadPaidUserSet(allUserIds, schema.has_paid_plans)

  const combined = []

  for (const hp of homePostRows) {
    const publicItem = toPublicHomePost(hp)
    combined.push({
      ...publicItem,
      paid_visibility: paidUsers.has(String(hp.author_id)),
    })
  }

  for (const h of hatRows) {
    const origin = h.feed_visible ? 'bentofield' : 'showroom'
    const engagementType = canonicalEngagement(h.engagement_type)
    const realName = String(h.owner_full_name || h.username || 'Subscriber').trim()
    const username = cleanUsername(h.username)
    combined.push({
      id: `hat:${h.id}`,
      raw_id: h.id,
      origin,
      kind: origin === 'bentofield' ? 'bento_card' : 'showroom_hat',
      engagement_type: engagementType,
      user_id: h.user_id,
      real_name: realName,
      username,
      avatar_url: h.owner_avatar || null,
      title: String(h.card_purpose || h.hat_title || h.hat_name || h.category || '').trim(),
      category: h.category || '',
      body: '',
      media: {
        id: h.media_id || null,
        url: h.media_url,
        type: h.media_type === 'video' ? 'video' : 'image',
        caption: h.media_caption || '',
      },
      lga: h.lga || '',
      country: h.country || '',
      orbit_score: Number(h.orbit_score || 0),
      paid_visibility: paidUsers.has(String(h.user_id)),
      created_at: h.created_at,
      detail_path: origin === 'bentofield' ? `/hat/${encodeURIComponent(h.id)}` : `/showroom/${encodeURIComponent(h.id)}`,
    })
  }

  for (const g of galleryRows) {
    const realName = String(g.owner_full_name || g.username || 'Subscriber').trim()
    const username = cleanUsername(g.username)
    combined.push({
      id: `gallery:${g.id}`,
      raw_id: g.id,
      origin: 'showroom',
      kind: 'showroom_gallery',
      engagement_type: 'Exhibition / Showcase',
      user_id: g.user_id,
      real_name: realName,
      username,
      avatar_url: g.owner_avatar || null,
      title: String(g.caption || 'Showroom Showcase').trim().slice(0, 90),
      category: 'Entertainment',
      body: '',
      media: {
        id: g.id,
        url: g.media_url,
        type: g.media_type === 'video' ? 'video' : 'image',
        caption: g.caption || '',
      },
      lga: g.lga || '',
      country: g.country || '',
      orbit_score: Number(g.orbit_score || 0),
      paid_visibility: paidUsers.has(String(g.user_id)),
      created_at: g.created_at,
      detail_path: `/showroom/${encodeURIComponent(g.id)}`,
    })
  }

  for (const v of vibeRows) {
    const storedType = normalizeHomeEngagementFilter(v.auto_engagement_type)
    const classified = storedType ? { engagement_type: storedType, confidence: 1, ambiguous: false } : classifyVibeEngagement(v.body)
    const mediaList = Array.isArray(v.media) ? v.media : []
    const firstMedia = mediaList.find((item) => item && typeof item.url === 'string' && item.url)
    const realName = String(v.owner_full_name || v.username || 'Subscriber').trim()
    const username = cleanUsername(v.username)
    combined.push({
      id: `vibe:${v.id}`,
      raw_id: v.id,
      origin: 'vibes',
      kind: 'vibe',
      engagement_type: classified.engagement_type,
      classification_ambiguous: Boolean(classified.ambiguous),
      user_id: v.user_id,
      real_name: realName,
      username,
      avatar_url: v.owner_avatar || null,
      title: '',
      category: '',
      body: String(v.body || ''),
      media: firstMedia
        ? {
            id: firstMedia.public_id || v.id,
            url: firstMedia.url,
            type: firstMedia.type === 'video' ? 'video' : 'image',
            caption: '',
          }
        : null,
      lga: v.lga || '',
      country: v.country || '',
      orbit_score: Number(v.orbit_score || 0),
      paid_visibility: paidUsers.has(String(v.user_id)),
      created_at: v.created_at,
      detail_path: `/vibes/${encodeURIComponent(v.id)}/comments`,
    })
  }

  const filtered = combined.filter((item) => {
    if (filterType && item.engagement_type !== filterType) return false
    if (searchTerm) {
      const hay = [
        item.real_name,
        item.username,
        item.title,
        item.category,
        item.body,
        item.engagement_type,
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(searchTerm) && (!normalizedSearch || !hay.includes(normalizedSearch))) return false
    }
    return true
  })

  const nowMs = Date.now()
  const ranked = filtered
    .map((item) => {
      const rank = computeHomeRankScore(item, viewer, HOME_RANKING_CONFIG, nowMs)
      return {
        ...item,
        is_fresh: rank.isFresh,
        rank_score: rank.score,
      }
    })
    .sort((a, b) => {
      if (b.rank_score !== a.rank_score) return b.rank_score - a.rank_score
      const tDiff = (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
      if (tDiff !== 0) return tDiff
      return String(b.id).localeCompare(String(a.id))
    })

  const pageItems = ranked.slice(offset, offset + pageSize)
  const nextCursor = offset + pageItems.length < ranked.length ? String(offset + pageItems.length) : null

  return {
    items: pageItems,
    nextCursor,
    total: ranked.length,
    engagementTypes: ENGAGEMENT_TYPES,
    activeEngagement: filterType || 'All',
    rankingConfig: {
      freshnessHours: HOME_RANKING_CONFIG.freshnessHours,
      weights: HOME_RANKING_CONFIG.weights,
    },
  }
}

export async function getShowroomCascadeDirectory({ search = '', cursor = null, limit = 24 } = {}) {
  const schema = await inspectSchema()
  const searchTerm = String(search || '').trim().slice(0, 100).toLowerCase()
  const normalizedSearch = cleanUsername(searchTerm)
  const offset = safeOffset(cursor)
  const pageSize = safeLimit(limit, 24)

  const [hatRows, galleryRows] = await Promise.all([
    query(
      `SELECT h.id, h.user_id, h.username, h.category,
              COALESCE(h.orbit_score, 0)::int AS orbit_score,
              COALESCE(NULLIF(h.lga, ''), u.lga, '') AS lga,
              COALESCE(NULLIF(h.country, ''), u.country, '') AS country,
              h.created_at,
              u.full_name, u.avatar_url,
              m.url AS media_url, m.type AS media_type
       FROM hats h
       JOIN users u ON u.id = h.user_id
       LEFT JOIN LATERAL (
         SELECT url, type FROM hat_media hm
         WHERE hm.hat_id = h.id
           ${schema.has_screening_status ? "AND COALESCE(hm.screening_status, 'legacy') NOT IN ('pending', 'processing', 'held', 'rejected')" : ''}
         ORDER BY hm.created_at ASC, hm.id ASC
         LIMIT 1
       ) m ON TRUE
       WHERE h.active = true AND h.role = 'talent'
         AND m.url IS NOT NULL
         ${schema.has_hidden_hats ? 'AND NOT EXISTS (SELECT 1 FROM showroom_hidden_hats hidden WHERE hidden.hat_id = h.id)' : ''}
         ${schema.has_review_state ? "AND NOT EXISTS (SELECT 1 FROM showroom_review_state s WHERE s.hat_id = h.id AND s.status IN ('flagged', 'restricted'))" : ''}
         AND NOT (COALESCE(h.hat_title, '') || ' ' || COALESCE(h.hat_name, '') || ' ' || COALESCE(h.motto, '') ~* $1)
       ORDER BY h.created_at DESC`,
      [SHOWROOM_SQL_CONTACT_PATTERN],
    )
      .then((res) => res.rows)
      .catch(() => []),
    schema.has_gallery
      ? query(
          `SELECT p.id, p.author_id AS user_id, u.username, u.full_name, u.avatar_url,
                  COALESCE(u.lga, '') AS lga, COALESCE(u.country, '') AS country,
                  p.media_url, p.media_type, p.created_at
           FROM showroom_gallery_posts p
           JOIN users u ON u.id = p.author_id
           WHERE p.moderation_status = 'visible' AND p.deleted_at IS NULL
           ORDER BY p.created_at DESC`,
        )
          .then((res) => res.rows)
          .catch(() => [])
      : Promise.resolve([]),
  ])

  const byUser = new Map()
  const upsert = (row, isGallery = false) => {
    const uid = String(row.user_id)
    if (!byUser.has(uid)) {
      byUser.set(uid, {
        user_id: uid,
        username: cleanUsername(row.username),
        full_name: String(row.full_name || row.username || 'Creator').trim(),
        avatar_url: row.avatar_url || null,
        category: isGallery ? 'Entertainment' : row.category || '',
        lga: row.lga || '',
        country: row.country || '',
        orbit_score: Number(row.orbit_score || 0),
        showcase_count: 0,
        preview_media: [],
        latest_at: row.created_at,
      })
    }
    const entry = byUser.get(uid)
    entry.showcase_count += 1
    if (!entry.category && !isGallery && row.category) entry.category = row.category
    if (Number(row.orbit_score || 0) > entry.orbit_score) entry.orbit_score = Number(row.orbit_score || 0)
    if (row.media_url && entry.preview_media.length < 3) {
      entry.preview_media.push({
        id: row.id,
        url: row.media_url,
        type: row.media_type === 'video' ? 'video' : 'image',
      })
    }
    if ((Date.parse(row.created_at || '') || 0) > (Date.parse(entry.latest_at || '') || 0)) {
      entry.latest_at = row.created_at
    }
  }

  for (const row of hatRows) upsert(row, false)
  for (const row of galleryRows) upsert(row, true)

  const creators = [...byUser.values()]
    .filter((creator) => {
      if (!searchTerm) return true
      const hay = [creator.full_name, creator.username, creator.category, creator.lga, creator.country]
        .join(' ')
        .toLowerCase()
      return hay.includes(searchTerm) || (normalizedSearch && hay.includes(normalizedSearch))
    })
    .sort((a, b) => {
      if (b.showcase_count !== a.showcase_count) return b.showcase_count - a.showcase_count
      if (b.orbit_score !== a.orbit_score) return b.orbit_score - a.orbit_score
      return (Date.parse(b.latest_at || '') || 0) - (Date.parse(a.latest_at || '') || 0)
    })

  const pageItems = creators.slice(offset, offset + pageSize)
  return {
    creators: pageItems,
    total: creators.length,
    nextCursor: offset + pageItems.length < creators.length ? String(offset + pageItems.length) : null,
  }
}

export async function getShowroomCreatorHeader(creatorUsername) {
  const clean = cleanUsername(creatorUsername)
  if (!clean) return null
  const { rows } = await query(
    `SELECT u.id, u.username, u.full_name, u.avatar_url, u.bio, u.lga, u.country, u.role
     FROM users u
     WHERE LOWER(REGEXP_REPLACE(u.username, '^[@^]+', '')) = LOWER($1)
     LIMIT 1`,
    [clean],
  )
  return rows[0] || null
}
