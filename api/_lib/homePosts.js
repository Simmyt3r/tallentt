import { query } from './db.js'
import { showroomTextIssue } from './showroomEligibility.js'
import { formatTalentedNiche, normalizeNicheInput, HOME_CAPTION_MAX, HOME_POST_MAX_MEDIA } from '../../shared/homePost.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })

let tableReady = null
export async function ensureHomePostsTable() {
  if (tableReady) return tableReady
  tableReady = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS home_posts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          niche_title TEXT NOT NULL,
          display_niche_title TEXT NOT NULL,
          niche_cover JSONB NOT NULL,
          post_media JSONB NOT NULL DEFAULT '[]'::jsonb,
          caption TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_home_posts_author_created ON home_posts (author_id, created_at DESC)`)
      await query(`CREATE INDEX IF NOT EXISTS idx_home_posts_created ON home_posts (created_at DESC) WHERE deleted_at IS NULL`)
      return true
    } catch (error) {
      tableReady = null
      console.error('ensureHomePostsTable error:', error.message)
      return false
    }
  })()
  return tableReady
}

function isSafeMediaUrl(raw) {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 2048) return false
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function normalizeMediaItem(item, label = 'media') {
  if (!item || typeof item !== 'object') throw bad(400, `Invalid ${label} attachment.`)
  const url = String(item.url || '').trim()
  if (!isSafeMediaUrl(url)) throw bad(400, `Please upload a valid ${label} file.`)
  const type = item.type === 'video' ? 'video' : 'image'
  const publicId = item.public_id ? String(item.public_id).trim().slice(0, 220) : ''
  return { url, public_id: publicId, type }
}

const cleanUsername = (value) => String(value || '').trim().replace(/^[@^]+/, '')

export function toPublicHomePost(row) {
  const cover = row.niche_cover && typeof row.niche_cover === 'object'
    ? {
        url: row.niche_cover.url,
        public_id: row.niche_cover.public_id || '',
        type: row.niche_cover.type === 'video' ? 'video' : 'image',
      }
    : null
  const postMedia = Array.isArray(row.post_media)
    ? row.post_media
        .filter((item) => item && typeof item.url === 'string' && item.url)
        .map((item) => ({
          url: item.url,
          public_id: item.public_id || '',
          type: item.type === 'video' ? 'video' : 'image',
        }))
    : []
  const username = cleanUsername(row.username)
  const realName = String(row.full_name || username || 'Subscriber').trim()
  return {
    id: `home:${row.id}`,
    raw_id: row.id,
    origin: 'home',
    kind: 'home_post',
    engagement_type: 'Exhibition / Showcase',
    user_id: row.author_id,
    real_name: realName,
    username,
    avatar_url: row.avatar_url || null,
    niche_title: row.niche_title,
    display_niche_title: row.display_niche_title || formatTalentedNiche(row.niche_title),
    title: row.display_niche_title || formatTalentedNiche(row.niche_title),
    category: row.niche_title,
    caption: row.caption || '',
    body: row.caption || '',
    niche_cover: cover,
    media: cover,
    post_media: postMedia,
    lga: row.lga || '',
    country: row.country || '',
    orbit_score: Number(row.orbit_score || 0),
    created_at: row.created_at,
    detail_path: `/home?post=${encodeURIComponent(row.id)}`,
  }
}

export async function createHomePost(userId, body = {}) {
  if (!userId || !UUID_RE.test(String(userId))) throw bad(401, 'Sign in to publish a Home post.')
  const ready = await ensureHomePostsTable()
  if (!ready) throw bad(503, 'Home post storage is unavailable right now.')

  const nicheTitle = normalizeNicheInput(body.niche_title)
  if (!nicheTitle || nicheTitle.length < 2) {
    throw bad(400, 'Enter a niche title (at least 2 characters).')
  }
  const displayNicheTitle = formatTalentedNiche(nicheTitle)
  const caption = String(body.caption || '').trim().slice(0, HOME_CAPTION_MAX)

  const textIssue = showroomTextIssue(`${displayNicheTitle} ${caption}`)
  if (textIssue) throw bad(400, textIssue)

  if (!body.niche_cover || typeof body.niche_cover !== 'object') {
    throw bad(400, 'Upload a cover picture or video for your niche.')
  }
  const nicheCover = normalizeMediaItem(body.niche_cover, 'niche cover')

  const rawPostMedia = Array.isArray(body.post_media) ? body.post_media : []
  if (!rawPostMedia.length) {
    throw bad(400, 'Upload at least one picture or video for your post content.')
  }
  if (rawPostMedia.length > HOME_POST_MAX_MEDIA) {
    throw bad(400, `Upload up to ${HOME_POST_MAX_MEDIA} photos or videos per post.`)
  }
  const postMedia = rawPostMedia.map((item) => normalizeMediaItem(item, 'post'))

  // Ensure niche cover was explicitly uploaded separately rather than auto-extracted
  // from post content when both carry distinct Cloudinary public IDs.
  const { rows: inserted } = await query(
    `INSERT INTO home_posts (author_id, niche_title, display_niche_title, niche_cover, post_media, caption)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6)
     RETURNING id`,
    [userId, nicheTitle, displayNicheTitle, JSON.stringify(nicheCover), JSON.stringify(postMedia), caption],
  )
  const created = await getHomePostById(inserted[0].id)
  return { post: created }
}

export async function getHomePostById(postId) {
  if (!postId || !UUID_RE.test(String(postId))) throw bad(400, 'Invalid Home post ID.')
  const ready = await ensureHomePostsTable()
  if (!ready) return null
  const { rows } = await query(
    `SELECT p.*, u.username, u.full_name, u.avatar_url,
            COALESCE(u.lga, '') AS lga, COALESCE(u.country, '') AS country,
            COALESCE((SELECT MAX(h.orbit_score) FROM hats h WHERE h.user_id = p.author_id AND h.active = true), 0)::int AS orbit_score
     FROM home_posts p
     JOIN users u ON u.id = p.author_id
     WHERE p.id = $1 AND p.deleted_at IS NULL
     LIMIT 1`,
    [postId],
  )
  return rows[0] ? toPublicHomePost(rows[0]) : null
}

export async function listHomePosts({ authorId = null, creatorUsername = '', search = '', limit = 30, offset = 0 } = {}) {
  const ready = await ensureHomePostsTable()
  if (!ready) return []
  const safeLimit = Math.min(60, Math.max(1, Number.parseInt(String(limit || 30), 10) || 30))
  const safeOffset = Math.max(0, Number.parseInt(String(offset || 0), 10) || 0)
  const cleanCreator = cleanUsername(creatorUsername)
  const cleanSearch = String(search || '').trim().slice(0, 100)

  const { rows } = await query(
    `SELECT p.*, u.username, u.full_name, u.avatar_url,
            COALESCE(u.lga, '') AS lga, COALESCE(u.country, '') AS country,
            COALESCE((SELECT MAX(h.orbit_score) FROM hats h WHERE h.user_id = p.author_id AND h.active = true), 0)::int AS orbit_score
     FROM home_posts p
     JOIN users u ON u.id = p.author_id
     WHERE p.deleted_at IS NULL
       AND ($1::uuid IS NULL OR p.author_id = $1::uuid)
       AND ($2::text = '' OR LOWER(REGEXP_REPLACE(u.username, '^[@^]+', '')) = LOWER($2))
       AND ($3::text = '' OR p.display_niche_title ILIKE '%' || $3 || '%'
            OR p.niche_title ILIKE '%' || $3 || '%'
            OR p.caption ILIKE '%' || $3 || '%'
            OR u.full_name ILIKE '%' || $3 || '%'
            OR u.username ILIKE '%' || $3 || '%')
     ORDER BY p.created_at DESC, p.id DESC
     LIMIT $4 OFFSET $5`,
    [authorId && UUID_RE.test(String(authorId)) ? authorId : null, cleanCreator, cleanSearch, safeLimit, safeOffset],
  )
  return rows.map(toPublicHomePost)
}

export async function deleteHomePost(userId, postId) {
  if (!userId || !UUID_RE.test(String(userId))) throw bad(401, 'Sign in to delete your post.')
  if (!postId || !UUID_RE.test(String(postId))) throw bad(400, 'Invalid Home post ID.')
  const ready = await ensureHomePostsTable()
  if (!ready) throw bad(503, 'Home post storage is unavailable right now.')
  const { rowCount } = await query(
    `UPDATE home_posts SET deleted_at = NOW() WHERE id = $1 AND author_id = $2 AND deleted_at IS NULL`,
    [postId, userId],
  )
  if (!rowCount) throw bad(404, 'Home post not found or already deleted.')
  return { deleted: true }
}
