/**
 * Server-side engine for the ChombuTar Home Page Subscriber Discovery Gallery.
 *
 * - Auto-populates directly from eligible subscribers (`users`), optional
 *   `subscriber_home_profiles`, registered `subscriber_niches`, and active `hats`.
 * - NEVER requires subscribers to create separate Home posts or compulsory
 *   niche fields during registration.
 * - NEVER extracts images/videos from Showroom, Bentofield, or Vibes posts to
 *   generate cover pictures.
 * - Emits separate Home Cards for distinct Talent and Client activities while
 *   linking both Home Cards to ONE unified account & `/profile/<username>`.
 * - Evaluates and ranks each Home Card independently using its own attributable
 *   performance under the unchanged existing ranking criteria & weights.
 * - Includes `trending_engagement_type` strictly bound to the Talent Home Card's
 *   currently displayed trending niche (never account-wide).
 */

import { query } from './db.js'
import { formatTalentedNiche, normalizeNicheInput, HOME_NICHE_MAX } from '../../shared/homePost.js'
import { ENGAGEMENT_TYPES, normalizeEngagementType } from '../../shared/engagementTypes.js'
import {
  TRENDING_NICHE_CONFIG,
  HOME_SUBSCRIBER_RANK_CONFIG,
  classifyParticipationIdentities,
  computeSubscriberCardRank,
  computeTrendingNiche,
  normalizeMediaKind,
  normalizeSubscriberFilter,
  resolveCardMedia,
  selectTrendingEngagementType,
} from '../../shared/homeSubscriber.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_OFFSET = 5000
const DEFAULT_LIMIT = 24
const MAX_LIMIT = 48
const ALLOWED_EVENT_TYPES = new Set(['view', 'discovery', 'profile_visit', 'engagement'])
const bad = (status, message) => Object.assign(new Error(message), { status })
const cleanUsername = (value) => String(value || '').trim().replace(/^[@^]+/, '')

let schemaReadyPromise = null
export async function ensureHomeSubscriberSchema() {
  if (schemaReadyPromise) return schemaReadyPromise
  schemaReadyPromise = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS subscriber_home_profiles (
          user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          preferred_media_kind TEXT NOT NULL DEFAULT 'avatar'
            CHECK (preferred_media_kind IN ('avatar', 'cover_photo', 'cover_video')),
          cover_photo_url TEXT,
          cover_video_url TEXT,
          cover_video_poster_url TEXT,
          client_identity_enabled BOOLEAN NOT NULL DEFAULT FALSE,
          client_display_name TEXT,
          client_preferred_media_kind TEXT NOT NULL DEFAULT 'avatar'
            CHECK (client_preferred_media_kind IN ('avatar', 'cover_photo', 'cover_video')),
          client_cover_photo_url TEXT,
          client_cover_video_url TEXT,
          client_cover_video_poster_url TEXT,
          trending_niche_id UUID,
          trending_niche_evaluated_at TIMESTAMPTZ,
          preferred_niche_id UUID,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`ALTER TABLE subscriber_home_profiles ADD COLUMN IF NOT EXISTS preferred_niche_id UUID`).catch(() => {})
      await query(`
        CREATE TABLE IF NOT EXISTS subscriber_niches (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          niche_title TEXT NOT NULL,
          display_title TEXT NOT NULL,
          is_primary BOOLEAN NOT NULL DEFAULT FALSE,
          preferred_media_kind TEXT NOT NULL DEFAULT 'avatar'
            CHECK (preferred_media_kind IN ('avatar', 'cover_photo', 'cover_video')),
          cover_photo_url TEXT,
          cover_video_url TEXT,
          cover_video_poster_url TEXT,
          engagement_types JSONB NOT NULL DEFAULT '[]'::jsonb,
          trending_score DOUBLE PRECISION NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          archived_at TIMESTAMPTZ
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_subscriber_niches_user_active ON subscriber_niches (user_id, created_at DESC) WHERE archived_at IS NULL`)
      await query(`
        CREATE TABLE IF NOT EXISTS subscriber_niche_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          niche_id UUID NOT NULL REFERENCES subscriber_niches(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          viewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
          event_type TEXT NOT NULL CHECK (event_type IN ('view', 'discovery', 'profile_visit', 'engagement')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_niche_events_niche_created ON subscriber_niche_events (niche_id, created_at DESC)`)
      return true
    } catch (error) {
      schemaReadyPromise = null
      console.error('ensureHomeSubscriberSchema error:', error.message)
      return false
    }
  })()
  return schemaReadyPromise
}

function isSafeUrl(raw) {
  if (raw == null || raw === '') return true
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed.length > 2048) return false
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//')
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function normalizeUrl(raw, label = 'media URL') {
  if (raw == null || String(raw).trim() === '') return null
  const value = String(raw).trim()
  if (!isSafeUrl(value)) throw bad(400, `Provide a valid ${label}.`)
  return value
}

function normalizeEngagementList(list) {
  if (!Array.isArray(list)) return []
  const out = []
  const seen = new Set()
  for (const raw of list) {
    const norm = normalizeEngagementType(String(raw || '').trim())
    if (norm && ENGAGEMENT_TYPES.includes(norm) && !seen.has(norm)) {
      seen.add(norm)
      out.push(norm)
    }
  }
  return out
}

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

async function inspectAuxTables() {
  const { rows } = await query(`
    SELECT
      to_regclass('account_paid_plans') IS NOT NULL AS has_paid_plans,
      to_regclass('escrows') IS NOT NULL AS has_escrows,
      to_regclass('hats') IS NOT NULL AS has_hats
  `)
  return rows[0] || {}
}

async function loadViewerContext(userId) {
  if (!userId || !UUID_RE.test(String(userId))) return {}
  try {
    const { rows } = await query('SELECT lga, country FROM users WHERE id = $1 LIMIT 1', [userId])
    return rows[0] || {}
  } catch {
    return {}
  }
}

async function loadNicheMetrics(nicheIds, config = TRENDING_NICHE_CONFIG) {
  const map = new Map()
  if (!nicheIds.length) return map
  const rollingDays = Math.max(1, Number(config.rollingWindowDays) || 30)
  const growthDays = Math.max(1, Number(config.growthWindowDays) || 7)

  const { rows } = await query(
    `SELECT
       niche_id,
       COUNT(*) FILTER (WHERE event_type = 'view' AND created_at >= NOW() - ($2::int * INTERVAL '1 day'))::int AS views_count,
       COUNT(*) FILTER (WHERE event_type = 'discovery' AND created_at >= NOW() - ($2::int * INTERVAL '1 day'))::int AS discoveries_count,
       COUNT(*) FILTER (WHERE event_type = 'profile_visit' AND created_at >= NOW() - ($2::int * INTERVAL '1 day'))::int AS profile_visits_count,
       COUNT(*) FILTER (WHERE event_type = 'engagement' AND created_at >= NOW() - ($2::int * INTERVAL '1 day'))::int AS engagement_count,
       COUNT(*) FILTER (WHERE created_at >= NOW() - ($3::int * INTERVAL '1 day'))::int AS curr_period_interest,
       COUNT(*) FILTER (WHERE created_at < NOW() - ($3::int * INTERVAL '1 day') AND created_at >= NOW() - (($3::int * 2) * INTERVAL '1 day'))::int AS prev_period_interest
     FROM subscriber_niche_events
     WHERE niche_id = ANY($1::uuid[])
       AND created_at >= NOW() - (($2::int * 2) * INTERVAL '1 day')
     GROUP BY niche_id`,
    [nicheIds, rollingDays, growthDays],
  )
  for (const r of rows) {
    map.set(String(r.niche_id), {
      views_count: Number(r.views_count || 0),
      discoveries_count: Number(r.discoveries_count || 0),
      profile_visits_count: Number(r.profile_visits_count || 0),
      engagement_count: Number(r.engagement_count || 0),
      curr_period_interest: Number(r.curr_period_interest || 0),
      prev_period_interest: Number(r.prev_period_interest || 0),
    })
  }
  return map
}

function buildEffectiveNiches(registeredNiches, activeTalentHats, metricMap, userId) {
  const combined = []
  const seenTitles = new Set()

  for (const n of registeredNiches) {
    const clean = normalizeNicheInput(n.niche_title || n.display_title || '')
    if (!clean) continue
    seenTitles.add(clean.toLowerCase())
    const stats = metricMap.get(String(n.id)) || {}
    combined.push({
      id: n.id,
      user_id: userId,
      source: 'niche',
      niche_title: clean,
      display_title: formatTalentedNiche(clean),
      is_primary: Boolean(n.is_primary),
      preferred_media_kind: n.preferred_media_kind || 'avatar',
      cover_photo_url: n.cover_photo_url || null,
      cover_video_url: n.cover_video_url || null,
      cover_video_poster_url: n.cover_video_poster_url || null,
      engagement_types: Array.isArray(n.engagement_types) ? n.engagement_types : [],
      views_count: stats.views_count || 0,
      discoveries_count: stats.discoveries_count || 0,
      profile_visits_count: stats.profile_visits_count || 0,
      engagement_count: stats.engagement_count || 0,
      curr_period_interest: stats.curr_period_interest || 0,
      prev_period_interest: stats.prev_period_interest || 0,
      trending_score: Number(n.trending_score || 0),
      created_at: n.created_at,
    })
  }

  // Also include legacy active talent Hats as independent niches so existing
  // Talent subscribers appear automatically without compulsory extra fields.
  for (const h of activeTalentHats) {
    const label = normalizeNicheInput(h.hat_title || h.hat_name || h.category || '')
    if (!label || seenTitles.has(label.toLowerCase())) continue
    seenTitles.add(label.toLowerCase())
    const engTypes = normalizeEngagementList([h.engagement_type])
    combined.push({
      id: `hat:${h.id}`,
      raw_hat_id: h.id,
      user_id: userId,
      source: 'hat',
      niche_title: label,
      display_title: formatTalentedNiche(label),
      is_primary: combined.length === 0,
      preferred_media_kind: 'avatar',
      cover_photo_url: null,
      cover_video_url: null,
      cover_video_poster_url: null,
      engagement_types: engTypes,
      views_count: Math.max(0, Number(h.views || 0)),
      discoveries_count: Math.max(0, Number(h.discovery_count || 0)),
      profile_visits_count: 0,
      engagement_count: Math.max(0, Number(h.likes || 0)) + Math.max(0, Number(h.bookings || 0)) * 3,
      curr_period_interest: Math.max(0, Number(h.likes || 0)) + Math.max(0, Number(h.views || 0)),
      prev_period_interest: 0,
      trending_score: 0,
      created_at: h.created_at,
    })
  }

  return combined
}

/**
 * Main Home Page Subscriber Discovery Gallery query.
 * Automatically populated from eligible subscribers with ZERO compulsory Home posts.
 */
export async function getHomeSubscriberGallery({
  userId = null,
  identity = 'all',
  engagement = '',
  search = '',
  cursor = null,
  limit = DEFAULT_LIMIT,
} = {}) {
  await ensureHomeSubscriberSchema()
  const aux = await inspectAuxTables()
  const viewer = await loadViewerContext(userId)
  const filterIdentity = normalizeSubscriberFilter(identity)
  const rawEngagement = String(engagement || '').trim()
  const filterEngagement = rawEngagement && ENGAGEMENT_TYPES.some((t) => t.toLowerCase() === rawEngagement.toLowerCase())
    ? normalizeEngagementType(rawEngagement)
    : ''
  const searchTerm = String(search || '').trim().slice(0, 100).toLowerCase()
  const normalizedSearch = cleanUsername(searchTerm)
  const offset = safeOffset(cursor)
  const pageSize = safeLimit(limit)

  const { rows: userRows } = await query(`
    SELECT
      u.id, u.full_name, u.username, u.avatar_url, u.lga, u.country, u.role, u.company_suffix, u.created_at,
      p.preferred_media_kind, p.cover_photo_url, p.cover_video_url, p.cover_video_poster_url,
      p.client_identity_enabled, p.client_display_name,
      p.client_preferred_media_kind, p.client_cover_photo_url, p.client_cover_video_url, p.client_cover_video_poster_url,
      p.trending_niche_id, p.trending_niche_evaluated_at, p.preferred_niche_id, p.updated_at AS profile_updated_at
    FROM users u
    LEFT JOIN subscriber_home_profiles p ON p.user_id = u.id
    WHERE COALESCE(u.username, '') <> ''
      AND COALESCE(to_jsonb(u)->>'account_kind', 'individual') <> 'business_only'
    ORDER BY u.created_at DESC
    LIMIT 600
  `)

  const userIds = userRows.map((u) => u.id)
  if (!userIds.length) {
    return {
      cards: [],
      nextCursor: null,
      total: 0,
      activeIdentity: filterIdentity,
    }
  }

  const [nicheRes, hatRes, escrowClientRes, paidRes] = await Promise.all([
    query(
      `SELECT * FROM subscriber_niches
       WHERE user_id = ANY($1::uuid[]) AND archived_at IS NULL
       ORDER BY is_primary DESC, created_at ASC`,
      [userIds],
    ).catch(() => ({ rows: [] })),
    aux.has_hats
      ? query(
          `SELECT id, user_id, role, hat_title, hat_name, category, engagement_type,
                  COALESCE(orbit_score, 0)::int AS orbit_score,
                  COALESCE(views, 0)::int AS views,
                  COALESCE(likes, 0)::int AS likes,
                  COALESCE(bookings, 0)::int AS bookings,
                  created_at
           FROM hats
           WHERE user_id = ANY($1::uuid[]) AND active = TRUE
           ORDER BY created_at DESC`,
          [userIds],
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    aux.has_escrows
      ? query(
          `SELECT DISTINCT client_id AS user_id FROM escrows WHERE client_id = ANY($1::uuid[])`,
          [userIds],
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    aux.has_paid_plans
      ? query(
          `SELECT DISTINCT user_id FROM account_paid_plans
           WHERE user_id = ANY($1::uuid[])
             AND expires_at > NOW()
             AND COALESCE(plan_code, 'free') <> 'free'`,
          [userIds],
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ])

  const nicheRows = nicheRes.rows || []
  const nicheMetricMap = await loadNicheMetrics(nicheRows.map((n) => n.id)).catch(() => new Map())

  const nichesByUser = new Map()
  for (const n of nicheRows) {
    const uid = String(n.user_id)
    if (!nichesByUser.has(uid)) nichesByUser.set(uid, [])
    nichesByUser.get(uid).push(n)
  }

  const talentHatsByUser = new Map()
  const clientHatsByUser = new Map()
  // Track attributable Orbit & recency strictly per Home Card identity so dual
  // Talent and Client Home Cards compete independently under the existing ranking formula.
  const talentOrbitByUser = new Map()
  const clientOrbitByUser = new Map()
  const talentLatestActivityByUser = new Map()
  const clientLatestActivityByUser = new Map()
  const recordLatest = (map, uid, ts) => {
    const ms = Date.parse(ts || '') || 0
    if (ms > (Date.parse(map.get(uid) || '') || 0)) map.set(uid, ts)
  }

  for (const h of hatRes.rows || []) {
    const uid = String(h.user_id)
    const orbit = Number(h.orbit_score || 0)
    if (h.role === 'talent') {
      if (!talentHatsByUser.has(uid)) talentHatsByUser.set(uid, [])
      talentHatsByUser.get(uid).push(h)
      if (orbit > (talentOrbitByUser.get(uid) || 0)) talentOrbitByUser.set(uid, orbit)
      recordLatest(talentLatestActivityByUser, uid, h.created_at)
    } else if (h.role === 'client') {
      if (!clientHatsByUser.has(uid)) clientHatsByUser.set(uid, [])
      clientHatsByUser.get(uid).push(h)
      if (orbit > (clientOrbitByUser.get(uid) || 0)) clientOrbitByUser.set(uid, orbit)
      recordLatest(clientLatestActivityByUser, uid, h.created_at)
    }
  }
  for (const n of nicheRows) {
    recordLatest(talentLatestActivityByUser, String(n.user_id), n.updated_at || n.created_at)
  }

  const escrowClients = new Set((escrowClientRes.rows || []).map((r) => String(r.user_id)))
  const paidUsers = new Set((paidRes.rows || []).map((r) => String(r.user_id)))

  const cards = []
  const nowMs = Date.now()

  for (const u of userRows) {
    const uid = String(u.id)
    const username = cleanUsername(u.username)
    const realName = String(u.full_name || username || 'Subscriber').trim()
    const effectiveNiches = buildEffectiveNiches(
      nichesByUser.get(uid) || [],
      talentHatsByUser.get(uid) || [],
      nicheMetricMap,
      uid,
    )
    const hasTalentNiche = effectiveNiches.length > 0
    const hasClientActivity = Boolean(
      u.client_identity_enabled ||
        (clientHatsByUser.get(uid) || []).length > 0 ||
        escrowClients.has(uid) ||
        u.role === 'client' ||
        u.role === 'dual',
    )
    const identities = classifyParticipationIdentities({ hasTalentNiche, hasClientActivity })
    const paidVisibility = paidUsers.has(uid)
    const baseUpdated = u.profile_updated_at || u.created_at

    for (const identityType of identities) {
      if (identityType === 'talent') {
        const computed = computeTrendingNiche(effectiveNiches, {
          previousPrimaryNicheId: u.trending_niche_id,
          config: TRENDING_NICHE_CONFIG,
          nowMs,
        })
        const fixedPreferred = u.preferred_niche_id
          ? effectiveNiches.find((n) => String(n.id) === String(u.preferred_niche_id))
          : null
        const trendingNiche = fixedPreferred || computed.trendingNiche
        const additionalCount = Math.max(0, effectiveNiches.length - (trendingNiche ? 1 : 0))
        const trendingEngagementType = selectTrendingEngagementType(trendingNiche)
        const allEngagementTypes = Array.from(
          new Set(
            effectiveNiches.flatMap((n) => (Array.isArray(n.engagement_types) ? n.engagement_types : [])),
          ),
        )
        // Trending or preferred niche cover overrides Home Card cover if a dedicated cover exists for that niche.
        const media = resolveCardMedia({
          preferredKind: trendingNiche?.cover_video_url || trendingNiche?.cover_photo_url
            ? trendingNiche.preferred_media_kind
            : u.preferred_media_kind || 'avatar',
          avatarUrl: u.avatar_url,
          coverPhotoUrl: trendingNiche?.cover_photo_url || u.cover_photo_url,
          coverVideoUrl: trendingNiche?.cover_video_url || u.cover_video_url,
          coverVideoPosterUrl: trendingNiche?.cover_video_poster_url || u.cover_video_poster_url,
        })
        cards.push({
          card_id: `sub:${uid}:talent`,
          card_type: 'home_card',
          user_id: uid,
          identity: 'talent',
          display_name: realName,
          username,
          avatar_url: u.avatar_url || null,
          media,
          trending_niche: trendingNiche
            ? {
                id: trendingNiche.id,
                niche_title: trendingNiche.niche_title,
                display_title: trendingNiche.display_title,
                engagement_type: trendingEngagementType,
              }
            : null,
          trending_engagement_type: trendingEngagementType,
          additional_niches_count: additionalCount,
          all_niche_titles: effectiveNiches.map((n) => n.display_title),
          all_engagement_types: allEngagementTypes,
          lga: u.lga || '',
          country: u.country || '',
          orbit_score: talentOrbitByUser.get(uid) || 0,
          paid_visibility: paidVisibility,
          profile_path: `/profile/${encodeURIComponent(username)}`,
          created_at: u.created_at,
          rank_updated_at: talentLatestActivityByUser.get(uid) || baseUpdated,
        })
      } else if (identityType === 'client') {
        const clientName = String(
          u.client_display_name ||
            (u.company_suffix ? `${realName} ${u.company_suffix}` : realName),
        ).trim()
        const media = resolveCardMedia({
          preferredKind: u.client_cover_video_url || u.client_cover_photo_url
            ? u.client_preferred_media_kind
            : u.preferred_media_kind || 'avatar',
          avatarUrl: u.avatar_url,
          coverPhotoUrl: u.client_cover_photo_url || u.cover_photo_url,
          coverVideoUrl: u.client_cover_video_url || u.cover_video_url,
          coverVideoPosterUrl: u.client_cover_video_poster_url || u.cover_video_poster_url,
        })
        cards.push({
          card_id: `sub:${uid}:client`,
          card_type: 'home_card',
          user_id: uid,
          identity: 'client',
          display_name: clientName,
          username,
          avatar_url: u.avatar_url || null,
          media,
          trending_niche: null,
          trending_engagement_type: null,
          additional_niches_count: 0,
          all_niche_titles: [],
          lga: u.lga || '',
          country: u.country || '',
          orbit_score: clientOrbitByUser.get(uid) || 0,
          paid_visibility: paidVisibility,
          profile_path: `/profile/${encodeURIComponent(username)}`,
          created_at: u.created_at,
          rank_updated_at: clientLatestActivityByUser.get(uid) || baseUpdated,
        })
      } else {
        const media = resolveCardMedia({
          preferredKind: u.preferred_media_kind || 'avatar',
          avatarUrl: u.avatar_url,
          coverPhotoUrl: u.cover_photo_url,
          coverVideoUrl: u.cover_video_url,
          coverVideoPosterUrl: u.cover_video_poster_url,
        })
        cards.push({
          card_id: `sub:${uid}:guest`,
          card_type: 'home_card',
          user_id: uid,
          identity: 'guest',
          display_name: realName,
          username,
          avatar_url: u.avatar_url || null,
          media,
          trending_niche: null,
          trending_engagement_type: null,
          additional_niches_count: 0,
          all_niche_titles: [],
          lga: u.lga || '',
          country: u.country || '',
          orbit_score: 0,
          paid_visibility: paidVisibility,
          profile_path: `/profile/${encodeURIComponent(username)}`,
          created_at: u.created_at,
          rank_updated_at: baseUpdated,
        })
      }
    }
  }

  const filtered = cards.filter((card) => {
    if (filterIdentity !== 'all' && card.identity !== filterIdentity) return false
    if (filterEngagement) {
      const types = Array.isArray(card.all_engagement_types) ? card.all_engagement_types : []
      const matchesPrimary =
        card.trending_engagement_type &&
        card.trending_engagement_type.toLowerCase() === filterEngagement.toLowerCase()
      const matchesAny = types.some((t) => String(t).toLowerCase() === filterEngagement.toLowerCase())
      if (!matchesPrimary && !matchesAny) return false
    }
    if (searchTerm) {
      const hay = [
        card.display_name,
        card.username,
        card.identity,
        card.lga,
        card.country,
        ...(card.all_niche_titles || []),
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(searchTerm) && (!normalizedSearch || !hay.includes(normalizedSearch))) return false
    }
    return true
  })

  // Independent gallery ranking — does NOT read trending_niche or trending_score.
  const ranked = filtered
    .map((card) => ({
      ...card,
      rank_score: computeSubscriberCardRank(card, viewer, HOME_SUBSCRIBER_RANK_CONFIG, nowMs),
    }))
    .sort((a, b) => {
      if (b.rank_score !== a.rank_score) return b.rank_score - a.rank_score
      const tDiff = (Date.parse(b.created_at || '') || 0) - (Date.parse(a.created_at || '') || 0)
      if (tDiff !== 0) return tDiff
      return String(b.card_id).localeCompare(String(a.card_id))
    })

  // Strip internal search helper arrays while keeping rank_score out of public payload.
  const pageCards = ranked
    .slice(offset, offset + pageSize)
    .map(({ all_niche_titles: _unused, all_engagement_types: _unusedEng, rank_score: _score, ...clean }) => clean)
  const nextCursor = offset + pageCards.length < ranked.length ? String(offset + pageCards.length) : null

  return {
    homeCards: pageCards,
    cards: pageCards,
    nextCursor,
    total: ranked.length,
    activeIdentity: filterIdentity,
    activeEngagement: filterEngagement,
  }
}

export async function getMyHomeIdentitySettings(userId) {
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to manage your Home Card.')
  await ensureHomeSubscriberSchema()
  const aux = await inspectAuxTables()

  const { rows: users } = await query(
    `SELECT id, full_name, username, avatar_url, role, company_suffix, lga, country
     FROM users WHERE id = $1 LIMIT 1`,
    [userId],
  )
  const user = users[0]
  if (!user) throw bad(404, 'Account not found.')

  const [profileRes, nicheRes, hatRes, escrowRes] = await Promise.all([
    query('SELECT * FROM subscriber_home_profiles WHERE user_id = $1 LIMIT 1', [userId]),
    query(
      'SELECT * FROM subscriber_niches WHERE user_id = $1 AND archived_at IS NULL ORDER BY is_primary DESC, created_at ASC',
      [userId],
    ),
    aux.has_hats
      ? query('SELECT id, role, hat_title, hat_name, category, engagement_type, views, likes, bookings, created_at FROM hats WHERE user_id = $1 AND active = TRUE', [userId]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
    aux.has_escrows
      ? query('SELECT 1 FROM escrows WHERE client_id = $1 LIMIT 1', [userId]).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ])

  const profile = profileRes.rows[0] || {
    preferred_media_kind: 'avatar',
    cover_photo_url: null,
    cover_video_url: null,
    cover_video_poster_url: null,
    client_identity_enabled: false,
    client_display_name: null,
    client_preferred_media_kind: 'avatar',
    client_cover_photo_url: null,
    client_cover_video_url: null,
    client_cover_video_poster_url: null,
    trending_niche_id: null,
  }

  const metricMap = await loadNicheMetrics((nicheRes.rows || []).map((n) => n.id)).catch(() => new Map())
  const talentHats = (hatRes.rows || []).filter((h) => h.role === 'talent')
  const clientHats = (hatRes.rows || []).filter((h) => h.role === 'client')
  const effectiveNiches = buildEffectiveNiches(nicheRes.rows || [], talentHats, metricMap, userId)
  const hasClientActivity = Boolean(
    profile.client_identity_enabled ||
      clientHats.length > 0 ||
      (escrowRes.rows || []).length > 0 ||
      user.role === 'client' ||
      user.role === 'dual',
  )
  const identities = classifyParticipationIdentities({
    hasTalentNiche: effectiveNiches.length > 0,
    hasClientActivity,
  })
  const { trendingNiche, additionalNiches } = computeTrendingNiche(effectiveNiches, {
    previousPrimaryNicheId: profile.trending_niche_id,
    config: TRENDING_NICHE_CONFIG,
  })

  return {
    user: {
      id: user.id,
      full_name: user.full_name,
      username: cleanUsername(user.username),
      avatar_url: user.avatar_url || null,
      company_suffix: user.company_suffix || null,
    },
    identities,
    profile,
    trendingNiche,
    niches: trendingNiche ? [trendingNiche, ...additionalNiches] : effectiveNiches,
  }
}

export async function getPublicSubscriberNiches(username) {
  const clean = cleanUsername(username)
  if (!clean) throw bad(400, 'Missing username.')
  await ensureHomeSubscriberSchema()
  const aux = await inspectAuxTables()

  const { rows: users } = await query(
    `SELECT u.id, u.full_name, u.username, u.avatar_url, u.role, p.trending_niche_id, p.client_identity_enabled, p.client_display_name
     FROM users u
     LEFT JOIN subscriber_home_profiles p ON p.user_id = u.id
     WHERE LOWER(REGEXP_REPLACE(u.username, '^[@^]+', '')) = LOWER($1)
     LIMIT 1`,
    [clean],
  )
  const u = users[0]
  if (!u) throw bad(404, 'Subscriber not found.')

  const [nicheRes, hatRes] = await Promise.all([
    query(
      'SELECT * FROM subscriber_niches WHERE user_id = $1 AND archived_at IS NULL ORDER BY is_primary DESC, created_at ASC',
      [u.id],
    ).catch(() => ({ rows: [] })),
    aux.has_hats
      ? query(
          'SELECT id, role, hat_title, hat_name, category, engagement_type, views, likes, bookings, created_at FROM hats WHERE user_id = $1 AND active = TRUE',
          [u.id],
        ).catch(() => ({ rows: [] }))
      : Promise.resolve({ rows: [] }),
  ])

  const metricMap = await loadNicheMetrics((nicheRes.rows || []).map((n) => n.id)).catch(() => new Map())
  const talentHats = (hatRes.rows || []).filter((h) => h.role === 'talent')
  const effectiveNiches = buildEffectiveNiches(nicheRes.rows || [], talentHats, metricMap, u.id)
  const { trendingNiche, additionalNiches } = computeTrendingNiche(effectiveNiches, {
    previousPrimaryNicheId: u.trending_niche_id,
    config: TRENDING_NICHE_CONFIG,
  })
  const ordered = trendingNiche ? [trendingNiche, ...additionalNiches] : []

  return {
    subscriber: {
      id: u.id,
      full_name: u.full_name,
      username: cleanUsername(u.username),
      avatar_url: u.avatar_url || null,
      profile_path: `/profile/${encodeURIComponent(cleanUsername(u.username))}`,
    },
    trendingNicheId: trendingNiche?.id || null,
    niches: ordered.map((n) => ({
      id: n.id,
      source: n.source,
      raw_hat_id: n.raw_hat_id || null,
      niche_title: n.niche_title,
      display_title: n.display_title,
      is_trending: Boolean(n.is_trending),
      media: resolveCardMedia({
        preferredKind: n.preferred_media_kind,
        avatarUrl: null,
        coverPhotoUrl: n.cover_photo_url,
        coverVideoUrl: n.cover_video_url,
        coverVideoPosterUrl: n.cover_video_poster_url,
      }),
      engagement_types: Array.isArray(n.engagement_types) ? n.engagement_types : [],
    })),
  }
}

export async function saveHomeCardMedia(userId, payload = {}) {
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to update your Home Card media.')
  await ensureHomeSubscriberSchema()
  const target = payload.target === 'client' ? 'client' : 'main'
  const preferred = normalizeMediaKind(payload.preferred_media_kind, 'avatar')
  const photo = normalizeUrl(payload.cover_photo_url, 'cover photo URL')
  const video = normalizeUrl(payload.cover_video_url, 'cover video URL')
  const poster = normalizeUrl(payload.cover_video_poster_url, 'video poster URL')

  if (payload.avatar_url !== undefined) {
    const avatar = normalizeUrl(payload.avatar_url, 'profile picture URL')
    await query('UPDATE users SET avatar_url = $2 WHERE id = $1', [userId, avatar])
  }

  await query(
    `INSERT INTO subscriber_home_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  )

  if (target === 'client') {
    await query(
      `UPDATE subscriber_home_profiles
       SET client_preferred_media_kind = $2,
           client_cover_photo_url = COALESCE($3, CASE WHEN $4 THEN NULL ELSE client_cover_photo_url END),
           client_cover_video_url = COALESCE($5, CASE WHEN $6 THEN NULL ELSE client_cover_video_url END),
           client_cover_video_poster_url = COALESCE($7, CASE WHEN $8 THEN NULL ELSE client_cover_video_poster_url END),
           updated_at = NOW()
       WHERE user_id = $1`,
      [
        userId,
        preferred,
        photo,
        payload.clear_cover_photo === true,
        video,
        payload.clear_cover_video === true,
        poster,
        payload.clear_cover_video === true,
      ],
    )
  } else {
    await query(
      `UPDATE subscriber_home_profiles
       SET preferred_media_kind = $2,
           cover_photo_url = COALESCE($3, CASE WHEN $4 THEN NULL ELSE cover_photo_url END),
           cover_video_url = COALESCE($5, CASE WHEN $6 THEN NULL ELSE cover_video_url END),
           cover_video_poster_url = COALESCE($7, CASE WHEN $8 THEN NULL ELSE cover_video_poster_url END),
           updated_at = NOW()
       WHERE user_id = $1`,
      [
        userId,
        preferred,
        photo,
        payload.clear_cover_photo === true,
        video,
        payload.clear_cover_video === true,
        poster,
        payload.clear_cover_video === true,
      ],
    )
  }

  if (payload.preferred_niche_id !== undefined) {
    const fixedId = payload.preferred_niche_id && UUID_RE.test(String(payload.preferred_niche_id))
      ? String(payload.preferred_niche_id)
      : null
    if (fixedId) {
      const { rows: owns } = await query(
        'SELECT id FROM subscriber_niches WHERE id = $1 AND user_id = $2 AND archived_at IS NULL LIMIT 1',
        [fixedId, userId],
      )
      if (!owns.length) throw bad(404, 'Selected niche not found.')
    }
    await query(
      `UPDATE subscriber_home_profiles SET preferred_niche_id = $2, updated_at = NOW() WHERE user_id = $1`,
      [userId, fixedId],
    )
  }

  return getMyHomeIdentitySettings(userId)
}

export async function toggleClientIdentity(userId, payload = {}) {
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to update your Client identity.')
  await ensureHomeSubscriberSchema()
  const enabled = Boolean(payload.enabled)
  const displayName = payload.client_display_name != null
    ? String(payload.client_display_name).trim().slice(0, 80) || null
    : null

  await query(
    `INSERT INTO subscriber_home_profiles (user_id, client_identity_enabled, client_display_name, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id) DO UPDATE
       SET client_identity_enabled = EXCLUDED.client_identity_enabled,
           client_display_name = COALESCE($3, subscriber_home_profiles.client_display_name),
           updated_at = NOW()`,
    [userId, enabled, displayName],
  )
  return getMyHomeIdentitySettings(userId)
}

export async function upsertSubscriberNiche(userId, payload = {}) {
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to manage your niches.')
  await ensureHomeSubscriberSchema()

  const cleanTitle = normalizeNicheInput(payload.niche_title || '')
  if (cleanTitle.length < 2 || cleanTitle.length > HOME_NICHE_MAX) {
    throw bad(400, `Enter a niche title between 2 and ${HOME_NICHE_MAX} characters.`)
  }
  const displayTitle = formatTalentedNiche(cleanTitle)
  const preferred = normalizeMediaKind(payload.preferred_media_kind, 'avatar')
  const photo = normalizeUrl(payload.cover_photo_url, 'niche cover photo URL')
  const video = normalizeUrl(payload.cover_video_url, 'niche cover video URL')
  const poster = normalizeUrl(payload.cover_video_poster_url, 'niche video poster URL')
  const engagementTypes = normalizeEngagementList(payload.engagement_types)
  const isPrimary = Boolean(payload.is_primary)

  if (payload.id && UUID_RE.test(String(payload.id))) {
    const { rows: existing } = await query(
      'SELECT * FROM subscriber_niches WHERE id = $1 AND user_id = $2 AND archived_at IS NULL LIMIT 1',
      [payload.id, userId],
    )
    if (!existing.length) throw bad(404, 'Niche not found.')
    if (isPrimary) {
      await query('UPDATE subscriber_niches SET is_primary = FALSE WHERE user_id = $1 AND archived_at IS NULL', [userId])
    }
    await query(
      `UPDATE subscriber_niches
       SET niche_title = $3,
           display_title = $4,
           is_primary = CASE WHEN $5 THEN TRUE ELSE is_primary END,
           preferred_media_kind = $6,
           cover_photo_url = CASE WHEN $7 THEN NULL ELSE COALESCE($8, cover_photo_url) END,
           cover_video_url = CASE WHEN $9 THEN NULL ELSE COALESCE($10, cover_video_url) END,
           cover_video_poster_url = CASE WHEN $9 THEN NULL ELSE COALESCE($11, cover_video_poster_url) END,
           engagement_types = $12::jsonb,
           updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [
        payload.id,
        userId,
        cleanTitle,
        displayTitle,
        isPrimary,
        preferred,
        payload.clear_cover_photo === true,
        photo,
        payload.clear_cover_video === true,
        video,
        poster,
        JSON.stringify(engagementTypes),
      ],
    )
  } else {
    const { rows: countRows } = await query(
      'SELECT COUNT(*)::int AS c FROM subscriber_niches WHERE user_id = $1 AND archived_at IS NULL',
      [userId],
    )
    if ((countRows[0]?.c || 0) >= 20) {
      throw bad(400, 'You can register up to 20 niches on one profile.')
    }
    const makePrimary = isPrimary || (countRows[0]?.c || 0) === 0
    if (makePrimary) {
      await query('UPDATE subscriber_niches SET is_primary = FALSE WHERE user_id = $1 AND archived_at IS NULL', [userId])
    }
    await query(
      `INSERT INTO subscriber_niches
         (user_id, niche_title, display_title, is_primary, preferred_media_kind,
          cover_photo_url, cover_video_url, cover_video_poster_url, engagement_types)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [userId, cleanTitle, displayTitle, makePrimary, preferred, photo, video, poster, JSON.stringify(engagementTypes)],
    )
  }

  await recalculateTrendingNiches(userId).catch(() => {})
  return getMyHomeIdentitySettings(userId)
}

export async function deleteSubscriberNiche(userId, nicheId) {
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to remove a niche.')
  if (!UUID_RE.test(String(nicheId || ''))) throw bad(400, 'Invalid niche.')
  await ensureHomeSubscriberSchema()
  const { rowCount } = await query(
    `UPDATE subscriber_niches SET archived_at = NOW(), is_primary = FALSE, updated_at = NOW()
     WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`,
    [nicheId, userId],
  )
  if (!rowCount) throw bad(404, 'Niche not found.')
  await recalculateTrendingNiches(userId).catch(() => {})
  return getMyHomeIdentitySettings(userId)
}

export async function trackNicheEvent(viewerId, payload = {}) {
  await ensureHomeSubscriberSchema()
  const nicheId = String(payload.niche_id || '').trim()
  const eventType = String(payload.event_type || '').trim().toLowerCase()
  if (!UUID_RE.test(nicheId)) throw bad(400, 'Invalid niche.')
  if (!ALLOWED_EVENT_TYPES.has(eventType)) throw bad(400, 'Invalid niche event type.')

  const { rows: nicheRows } = await query(
    'SELECT id, user_id FROM subscriber_niches WHERE id = $1 AND archived_at IS NULL LIMIT 1',
    [nicheId],
  )
  if (!nicheRows.length) return { recorded: false }
  const ownerId = nicheRows[0].user_id
  if (viewerId && String(viewerId) === String(ownerId)) {
    // Self-interactions do not inflate trending niche metrics.
    return { recorded: false }
  }

  await query(
    `INSERT INTO subscriber_niche_events (niche_id, user_id, viewer_id, event_type)
     VALUES ($1, $2, $3, $4)`,
    [nicheId, ownerId, viewerId && UUID_RE.test(String(viewerId)) ? viewerId : null, eventType],
  )
  return { recorded: true }
}

export async function recalculateTrendingNiches(userId = null) {
  await ensureHomeSubscriberSchema()
  const targetRows = userId && UUID_RE.test(String(userId))
    ? [{ user_id: userId }]
    : (await query('SELECT DISTINCT user_id FROM subscriber_niches WHERE archived_at IS NULL')).rows

  let updated = 0
  for (const { user_id: uid } of targetRows) {
    const [{ rows: niches }, { rows: profiles }] = await Promise.all([
      query(
        'SELECT * FROM subscriber_niches WHERE user_id = $1 AND archived_at IS NULL ORDER BY is_primary DESC, created_at ASC',
        [uid],
      ),
      query('SELECT trending_niche_id FROM subscriber_home_profiles WHERE user_id = $1 LIMIT 1', [uid]),
    ])
    if (!niches.length) continue
    const metricMap = await loadNicheMetrics(niches.map((n) => n.id)).catch(() => new Map())
    const enriched = niches.map((n) => ({
      ...n,
      ...(metricMap.get(String(n.id)) || {
        views_count: 0,
        discoveries_count: 0,
        profile_visits_count: 0,
        engagement_count: 0,
        curr_period_interest: 0,
        prev_period_interest: 0,
      }),
    }))
    const { trendingNiche, scores } = computeTrendingNiche(enriched, {
      previousPrimaryNicheId: profiles[0]?.trending_niche_id || null,
      config: TRENDING_NICHE_CONFIG,
    })
    for (const [id, score] of Object.entries(scores)) {
      await query('UPDATE subscriber_niches SET trending_score = $2, updated_at = NOW() WHERE id = $1', [id, score])
    }
    if (trendingNiche?.id && UUID_RE.test(String(trendingNiche.id))) {
      await query(
        `INSERT INTO subscriber_home_profiles (user_id, trending_niche_id, trending_niche_evaluated_at, updated_at)
         VALUES ($1, $2, NOW(), NOW())
         ON CONFLICT (user_id) DO UPDATE
           SET trending_niche_id = EXCLUDED.trending_niche_id,
               trending_niche_evaluated_at = NOW(),
               updated_at = NOW()`,
        [uid, trendingNiche.id],
      )
      updated += 1
    }
  }
  return { updated }
}
