/**
 * Shared pure domain rules for the ChombuTar Home Page Subscriber Discovery Gallery.
 *
 * Key guarantees:
 * 1. Participation identities (Talent, Client, Guest) are NOT mutually exclusive.
 *    A subscriber may simultaneously be Talent and Client with separate Home Cards
 *    pointing to ONE unified account, username, wallet, and profile.
 * 2. Trending niche determination is strictly SEPARATE from overall Home Card ranking.
 * 3. Home Card covers come ONLY from subscriber-selected profile/cover media — never
 *    extracted from Showroom, Bentofield, or Vibes posts.
 * 4. Trending engagement type on a Talent Home Card is strictly bound to its displayed
 *    trending niche (never assigned account-wide and never converted into Home filters).
 */

import { formatTalentedNiche, normalizeNicheInput } from './homePost.js'

export const HOME_SUBSCRIBER_FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'talent', label: 'Talents' },
  { id: 'client', label: 'Clients' },
  { id: 'guest', label: 'Guests' },
])

export const ALLOWED_MEDIA_KINDS = new Set(['avatar', 'cover_photo', 'cover_video'])

export const TRENDING_NICHE_CONFIG = Object.freeze({
  rollingWindowDays: 30,
  growthWindowDays: 7,
  /** Minimum relative score lead required to replace the previously established primary niche. */
  switchMarginPct: 0.12,
  /** Below this composite score, retain the previous primary niche as fallback. */
  minEvidenceScore: 0.05,
  /** Configurable performance weights (sum to 1.0). */
  weights: Object.freeze({
    views: 0.25,
    discoveries: 0.20,
    profileVisits: 0.20,
    engagement: 0.20,
    growth: 0.15,
  }),
})

export const HOME_SUBSCRIBER_RANK_CONFIG = Object.freeze({
  freshnessHours: 48,
  freshnessBoost: 30,
  weights: Object.freeze({
    orbit: 0.45,
    paidVisibility: 0.30,
    location: 0.25,
  }),
  orbitCap: 200,
  locationScores: Object.freeze({
    exactLga: 100,
    sameCountry: 45,
  }),
})

export function normalizeMediaKind(raw, fallback = 'avatar') {
  const value = String(raw || '').trim().toLowerCase()
  return ALLOWED_MEDIA_KINDS.has(value) ? value : fallback
}

export function normalizeSubscriberFilter(raw) {
  const value = String(raw || '').trim().toLowerCase()
  if (value === 'talent' || value === 'talents') return 'talent'
  if (value === 'client' || value === 'clients') return 'client'
  if (value === 'guest' || value === 'guests') return 'guest'
  return 'all'
}

/**
 * Resolve the card visual strictly from subscriber-selected profile/cover media.
 * Never extracts images or video thumbnails from posts.
 */
export function resolveCardMedia({
  preferredKind = 'avatar',
  avatarUrl = null,
  coverPhotoUrl = null,
  coverVideoUrl = null,
  coverVideoPosterUrl = null,
} = {}) {
  const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const avatar = clean(avatarUrl)
  const photo = clean(coverPhotoUrl)
  const video = clean(coverVideoUrl)
  const poster = clean(coverVideoPosterUrl)
  const preferred = normalizeMediaKind(preferredKind, 'avatar')

  if (preferred === 'cover_video' && video) {
    return { kind: 'cover_video', type: 'video', url: video, poster_url: poster || photo || avatar || null }
  }
  if (preferred === 'cover_photo' && photo) {
    return { kind: 'cover_photo', type: 'image', url: photo, poster_url: null }
  }
  if (preferred === 'avatar' && avatar) {
    return { kind: 'avatar', type: 'image', url: avatar, poster_url: null }
  }
  // Safe fallback strictly within subscriber-uploaded cover/profile media (never posts).
  if (video) return { kind: 'cover_video', type: 'video', url: video, poster_url: poster || photo || avatar || null }
  if (photo) return { kind: 'cover_photo', type: 'image', url: photo, poster_url: null }
  if (avatar) return { kind: 'avatar', type: 'image', url: avatar, poster_url: null }
  return null
}

/**
 * Classify a subscriber's non-mutually-exclusive participation identities.
 * - Talent: has at least one registered active niche.
 * - Client: has registered client activity (client Hat, hiring/booking/escrow, or enabled flag).
 * - Guest: neither Talent nor Client activity.
 */
export function classifyParticipationIdentities({ hasTalentNiche = false, hasClientActivity = false } = {}) {
  const identities = []
  if (hasTalentNiche) identities.push('talent')
  if (hasClientActivity) identities.push('client')
  if (identities.length === 0) identities.push('guest')
  return identities
}

function safeNonNegative(n) {
  const num = Number(n)
  return Number.isFinite(num) && num > 0 ? num : 0
}

function ageDaysFrom(createdAt, nowMs, rollingWindowDays) {
  const ms = Date.parse(createdAt || '')
  if (!Number.isFinite(ms) || ms <= 0) return rollingWindowDays
  const days = Math.max(1, (nowMs - ms) / 86400000)
  return Math.min(rollingWindowDays, days)
}

/**
 * Dynamically calculate the currently trending niche among a subscriber's registered niches.
 *
 * Rules implemented:
 * - 0 niches -> null
 * - 1 niche -> that single niche immediately (no extra scoring needed)
 * - Multiple niches -> age-normalised weighted score across views, discoveries,
 *   profile visits, meaningful engagement, and recent growth rate.
 * - Prevents unfair advantages from account age or audience size via per-day
 *   normalisation and max-scaling within the subscriber's own niche pool.
 * - Applies hysteresis (`switchMarginPct`) to prevent flapping on insignificant noise.
 * - Falls back to `previousPrimaryNicheId` (or marked `is_primary`) on ties or low evidence.
 */
export function computeTrendingNiche(
  niches = [],
  { previousPrimaryNicheId = null, config = TRENDING_NICHE_CONFIG, nowMs = Date.now() } = {},
) {
  const active = (Array.isArray(niches) ? niches : []).filter((n) => n && !n.archived_at)
  if (active.length === 0) {
    return { trendingNiche: null, additionalNiches: [], additionalCount: 0, scores: {} }
  }

  const normalized = active.map((n) => {
    const cleanTitle = normalizeNicheInput(n.niche_title || n.display_title || '')
    const displayTitle = formatTalentedNiche(cleanTitle)
    return {
      ...n,
      niche_title: cleanTitle,
      display_title: displayTitle,
    }
  }).filter((n) => n.niche_title)

  if (normalized.length === 0) {
    return { trendingNiche: null, additionalNiches: [], additionalCount: 0, scores: {} }
  }

  if (normalized.length === 1) {
    const only = normalized[0]
    return {
      trendingNiche: { ...only, is_trending: true, trending_score: Number(only.trending_score || 0) },
      additionalNiches: [],
      additionalCount: 0,
      scores: { [only.id]: Number(only.trending_score || 0) },
    }
  }

  const windowDays = Math.max(1, Number(config.rollingWindowDays) || 30)
  const w = config.weights || TRENDING_NICHE_CONFIG.weights

  // Age-normalised daily rates prevent older niches from coasting on lifetime totals.
  const metrics = normalized.map((n) => {
    const ageDays = ageDaysFrom(n.created_at, nowMs, windowDays)
    const viewsRate = safeNonNegative(n.views_count) / ageDays
    const discoveriesRate = safeNonNegative(n.discoveries_count) / ageDays
    const visitsRate = safeNonNegative(n.profile_visits_count) / ageDays
    const engagementRate = safeNonNegative(n.engagement_count) / ageDays

    // Growth rate comparing recent window interest to prior window interest (smoothed +1).
    const curr = safeNonNegative(n.curr_period_interest)
    const prev = safeNonNegative(n.prev_period_interest)
    const growthRaw = curr === 0 && prev === 0 ? 0 : Math.max(0, (curr - prev) / (prev + 1))

    return {
      id: n.id,
      viewsRate,
      discoveriesRate,
      visitsRate,
      engagementRate,
      growthRaw,
      totalSignal:
        safeNonNegative(n.views_count) +
        safeNonNegative(n.discoveries_count) +
        safeNonNegative(n.profile_visits_count) +
        safeNonNegative(n.engagement_count) +
        curr,
    }
  })

  const maxOf = (key) => Math.max(0, ...metrics.map((m) => m[key]))
  const maxViews = maxOf('viewsRate')
  const maxDiscoveries = maxOf('discoveriesRate')
  const maxVisits = maxOf('visitsRate')
  const maxEngagement = maxOf('engagementRate')
  const maxGrowth = maxOf('growthRaw')

  const scoreMap = {}
  const scored = normalized.map((n, i) => {
    const m = metrics[i]
    const norm = (val, max) => (max > 0 ? val / max : 0)
    const rawScore =
      norm(m.viewsRate, maxViews) * w.views +
      norm(m.discoveriesRate, maxDiscoveries) * w.discoveries +
      norm(m.visitsRate, maxVisits) * w.profileVisits +
      norm(m.engagementRate, maxEngagement) * w.engagement +
      norm(m.growthRaw, maxGrowth) * w.growth
    const score = Number(rawScore.toFixed(4))
    scoreMap[n.id] = score
    return { niche: n, score, totalSignal: m.totalSignal }
  })

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (b.totalSignal !== a.totalSignal) return b.totalSignal - a.totalSignal
    return String(a.niche.created_at || '').localeCompare(String(b.niche.created_at || ''))
  })

  const top = scored[0]
  const fallbackEntry =
    (previousPrimaryNicheId && scored.find((s) => String(s.niche.id) === String(previousPrimaryNicheId))) ||
    scored.find((s) => s.niche.is_primary) ||
    top

  let winner = top
  if (top.score < (config.minEvidenceScore ?? 0.05) || top.totalSignal === 0) {
    // Insufficient evidence: retain established primary niche.
    winner = fallbackEntry
  } else if (fallbackEntry && String(fallbackEntry.niche.id) !== String(top.niche.id)) {
    // Hysteresis margin: challenger must exceed established primary by switchMarginPct.
    const margin = Math.max(0, Number(config.switchMarginPct ?? 0.12))
    const requiredScore = fallbackEntry.score * (1 + margin)
    if (fallbackEntry.score > 0 && top.score < requiredScore) {
      winner = fallbackEntry
    } else if (top.score === fallbackEntry.score) {
      winner = fallbackEntry
    }
  }

  const trendingNiche = {
    ...winner.niche,
    is_trending: true,
    trending_score: winner.score,
  }
  const additionalNiches = scored
    .filter((s) => String(s.niche.id) !== String(winner.niche.id))
    .map((s) => ({
      ...s.niche,
      is_trending: false,
      trending_score: s.score,
    }))

  return {
    trendingNiche,
    additionalNiches,
    additionalCount: additionalNiches.length,
    scores: scoreMap,
  }
}

/**
 * Overall Home gallery ranking — strictly independent from trending-niche determination.
 * Never consumes `trending_score` or `trending_niche`.
 */
export function computeSubscriberCardRank(
  card,
  viewer = {},
  config = HOME_SUBSCRIBER_RANK_CONFIG,
  nowMs = Date.now(),
) {
  const createdMs = Date.parse(card?.rank_updated_at || card?.created_at || '') || 0
  const ageHours = createdMs > 0 ? Math.max(0, (nowMs - createdMs) / 3600000) : Infinity
  const isFresh = ageHours <= config.freshnessHours

  const orbitNorm = Math.min(config.orbitCap, safeNonNegative(card?.orbit_score)) / config.orbitCap
  const paidNorm = card?.paid_visibility ? 1 : 0

  let locRaw = 0
  const viewerLga = String(viewer?.lga || '').trim().toLowerCase()
  const viewerCountry = String(viewer?.country || '').trim().toLowerCase()
  const cardLga = String(card?.lga || '').trim().toLowerCase()
  const cardCountry = String(card?.country || '').trim().toLowerCase()
  if (viewerLga && cardLga && viewerLga === cardLga) locRaw = config.locationScores.exactLga
  else if (viewerCountry && cardCountry && viewerCountry === cardCountry) locRaw = config.locationScores.sameCountry
  const locNorm = Math.min(1, locRaw / config.locationScores.exactLga)

  const baseScore =
    100 *
    (config.weights.orbit * orbitNorm +
      config.weights.paidVisibility * paidNorm +
      config.weights.location * locNorm)

  const freshnessTerm = isFresh
    ? config.freshnessBoost * (1 - (ageHours / Math.max(1, config.freshnessHours)) * 0.5)
    : 0

  return Number((baseScore + freshnessTerm).toFixed(4))
}

/**
 * For Showroom and Bentofield posts that support multiple engagement types:
 * show the most relevant type prominently and collapse extras behind "+N More".
 */
export function collapseEngagementTypes(types = [], preferredPrimary = '') {
  const list = [...new Set((Array.isArray(types) ? types : [types]).map((t) => String(t || '').trim()).filter(Boolean))]
  if (list.length === 0) return { primary: '', additional: [], additionalCount: 0 }
  const preferred = String(preferredPrimary || '').trim()
  const primary = preferred && list.includes(preferred) ? preferred : list[0]
  const additional = list.filter((t) => t !== primary)
  return { primary, additional, additionalCount: additional.length }
}

/**
 * Select the trending engagement type strictly associated with a Talent Home Card's
 * currently displayed trending niche. Returns null when the niche has no engagement type.
 */
export function selectTrendingEngagementType(niche) {
  if (!niche || !Array.isArray(niche.engagement_types) || niche.engagement_types.length === 0) {
    return null
  }
  const primary = String(niche.engagement_types[0] || '').trim()
  return primary || null
}
