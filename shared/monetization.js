/**
 * Shared rules, constants, pricing models, and math helpers for:
 * 1. Existing ChombuTar Engagement / Gig / Live / Billing / Salary Tracking fees.
 * 2. Content Monetization & Product Commerce (audiovisual first, extensible `media_kind`).
 */

// ── Existing Engagement / Gig / Live / Billing Policy ───────────────────────

export const GIG_FEE_BPS = 500 // 5% talent-side gig fee
export const LIVE_BOOK_SURCHARGE_BPS = 50 // +0.5% Live booking surcharge
export const LIVE_BOOK_FEE_BPS = GIG_FEE_BPS + LIVE_BOOK_SURCHARGE_BPS // 5.5%
export const LIVE_TIP_FEE_BPS = 2000 // 20% Live tips & support default fee
export const BUSINESS_VERIFICATION_FEE_NGN = 3000
const MAX_PG_INT = 2_147_483_647

export const TALENT_PLANS = Object.freeze([
  Object.freeze({ id: 'free', name: 'Free', amountNaira: 0, available: true }),
  Object.freeze({ id: 'green_pro', name: 'Green Pro', amountNaira: null, available: false }),
  Object.freeze({ id: 'black_vaulted', name: 'Black Vaulted', amountNaira: null, available: false }),
])

export const CLIENT_PLANS = Object.freeze([
  Object.freeze({ id: 'free', name: 'Free', amountNaira: 0, available: true }),
  Object.freeze({ id: 'business', name: 'Business', amountNaira: null, available: false }),
  Object.freeze({ id: 'enterprise', name: 'Enterprise', amountNaira: null, available: false }),
])

function assertSafeNairaAmount(value, label = 'Amount') {
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_PG_INT) {
    throw new Error(`${label} must be a whole NGN amount between 1 and ${MAX_PG_INT}.`)
  }
  return value
}

export function percentageFee(amount, rateBps = GIG_FEE_BPS) {
  const value = Number(amount)
  const bps = Number(rateBps)
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_PG_INT) {
    throw new Error('Amount must be a non-negative whole NGN integer.')
  }
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new Error('Rate bps must be an integer between 0 and 10000.')
  }
  return Math.floor((value * bps + 5000) / 10000)
}

export function gigQuote(gigAmount, rateBps = GIG_FEE_BPS) {
  const amount = assertSafeNairaAmount(gigAmount, 'Gig amount')
  const platformFee = percentageFee(amount, rateBps)
  return {
    currency: 'NGN',
    gigAmount: amount,
    platformFee,
    clientTotal: amount,
    talentNet: amount - platformFee,
    feePayer: 'talent',
    rateBps,
  }
}

export function gigReleaseFee(totalAmount, previousGross, releaseGross, rateBps = GIG_FEE_BPS) {
  assertSafeNairaAmount(totalAmount, 'Total gig amount')
  const prev = Number(previousGross || 0)
  const rel = Number(releaseGross || 0)
  if (!Number.isSafeInteger(prev) || prev < 0 || !Number.isSafeInteger(rel) || rel < 0 || prev + rel > totalAmount) {
    throw new Error('Invalid milestone release amount.')
  }
  return percentageFee(prev + rel, rateBps) - percentageFee(prev, rateBps)
}

export function salaryTrackingQuote(salary, method) {
  const amount = assertSafeNairaAmount(salary, 'Salary')
  if (method === 'bank_transfer') {
    return {
      currency: 'NGN',
      salary: amount,
      method,
      trackingFee: percentageFee(amount, 200),
      rateBps: 200,
      note: 'Records salary report only; ChombuTar does not transfer or verify bank payments.',
    }
  }
  if (method === 'cash') {
    return {
      currency: 'NGN',
      salary: amount,
      method,
      trackingFee: percentageFee(amount, 100),
      rateBps: 100,
      note: 'Records salary report only; ChombuTar does not transfer or verify cash payments.',
    }
  }
  if (method === 'escrow') {
    throw new Error('Admin-approved fixed monthly tracking fee is required for escrow salary tracking.')
  }
  throw new Error('Invalid salary payment method.')
}

export function businessVerificationQuote() {
  return {
    currency: 'NGN',
    verificationFee: BUSINESS_VERIFICATION_FEE_NGN,
    automaticVerification: false,
  }
}

// ── Content Monetization & Product Commerce ─────────────────────────────────

export const MONETIZATION_DEFAULT_COMMISSION_BPS = 1000 // 10% ChombuTar, 90% Creator
export const MONETIZATION_MIN_PRICE_NGN = 100
export const MONETIZATION_MAX_PRICE_NGN = 50_000_000

export const MONETIZATION_MEDIA_KINDS = Object.freeze([
  'audiovisual',
])

export const MONETIZATION_FUTURE_MEDIA_KINDS = Object.freeze([
  'audio',
  'publication',
  'photography',
  'artwork',
  'digital_design',
])

export const MONETIZATION_CATEGORIES = Object.freeze([
  { slug: 'film', label: 'Complete Movie / Film', mediaKind: 'audiovisual' },
  { slug: 'drama_series', label: 'Drama Series / TV Production', mediaKind: 'audiovisual' },
  { slug: 'episode', label: 'Individual Episode', mediaKind: 'audiovisual' },
  { slug: 'comedy_show', label: 'Comedy Show / Performance', mediaKind: 'audiovisual' },
  { slug: 'documentary', label: 'Documentary', mediaKind: 'audiovisual' },
  { slug: 'music_performance', label: 'Music Performance / Audiovisual', mediaKind: 'audiovisual' },
  { slug: 'educational_video', label: 'Educational / Instructional Video', mediaKind: 'audiovisual' },
])

export const MONETIZATION_CATEGORY_MAP = Object.freeze(
  Object.fromEntries(MONETIZATION_CATEGORIES.map((c) => [c.slug, c])),
)

export const SUBSCRIPTION_PERIODS = Object.freeze([
  { key: 'monthly', label: 'Monthly pass', days: 30 },
  { key: 'quarterly', label: 'Quarterly pass', days: 90 },
  { key: 'annual', label: 'Annual pass', days: 365 },
])

export const SUBSCRIPTION_PERIOD_MAP = Object.freeze(
  Object.fromEntries(SUBSCRIPTION_PERIODS.map((p) => [p.key, p])),
)

export const ACCESS_MODELS = Object.freeze([
  'video',
  'episode',
  'season',
  'series_subscription',
])

export const REVENUE_CLASS_FOR_ACCESS = Object.freeze({
  video: 'product_sale',
  episode: 'episode_sale',
  season: 'season_sale',
  series_subscription: 'series_subscription',
})

export const ALLOWED_DISCOVERY_SURFACES = Object.freeze(['showroom', 'vibes'])

export const COPYRIGHT_REASONS = Object.freeze([
  { key: 'piracy', label: 'Piracy or unauthorized redistribution' },
  { key: 'copyright', label: 'Copyright infringement / stolen work' },
  { key: 'unauthorized_monetization', label: 'Unauthorized commercialization of third-party content' },
  { key: 'ownership_dispute', label: 'Disputed ownership or collaborator split' },
])

export const STRIKE_LABELS = Object.freeze({
  warning: 'Formal warning',
  strike: 'Copyright strike',
  monetization_freeze: 'Monetization freeze',
  suspension: 'Account monetization suspended',
})

export function computeCommissionSplit(grossAmount, commissionBps = MONETIZATION_DEFAULT_COMMISSION_BPS) {
  const gross = Math.max(0, Math.round(Number(grossAmount) || 0))
  const bps = Math.min(10000, Math.max(0, Math.round(Number(commissionBps) || 0)))
  const platformFee = Math.floor((gross * bps + 5000) / 10000)
  const creatorPool = Math.max(0, gross - platformFee)
  return { gross, commissionBps: bps, platformFee, creatorPool }
}

/**
 * Distribute integer NGN `creatorPool` across collaborators according to `share_bps`
 * (must sum to 10000). Remainder naira (if any from rounding) go to the lead publisher
 * so the sum of allocations ALWAYS equals `creatorPool` exactly.
 */
export function distributeCreatorPool(creatorPool, collaborators = []) {
  const pool = Math.max(0, Math.round(Number(creatorPool) || 0))
  if (!collaborators.length) return []
  let allocated = 0
  const results = collaborators.map((c) => {
    const shareBps = Math.max(0, Math.round(Number(c.share_bps ?? c.shareBps) || 0))
    const amount = Math.floor((pool * shareBps) / 10000)
    allocated += amount
    return {
      user_id: c.user_id || c.userId,
      share_bps: shareBps,
      is_lead: Boolean(c.is_lead ?? c.isLead),
      amount,
    }
  })
  const remainder = pool - allocated
  if (remainder > 0 && results.length > 0) {
    const leadIndex = Math.max(0, results.findIndex((r) => r.is_lead))
    results[leadIndex].amount += remainder
  }
  return results
}

export function validateCollaboratorSplits(collaborators = []) {
  if (!Array.isArray(collaborators) || collaborators.length === 0) {
    return { ok: true, totalBps: 10000, normalized: [] }
  }
  const seen = new Set()
  let totalBps = 0
  let leadCount = 0
  const normalized = []
  for (const row of collaborators) {
    const username = String(row?.username || '').trim().replace(/^[@^]+/, '').toLowerCase()
    const userId = row?.user_id || row?.userId || null
    const key = userId || username
    if (!key) return { ok: false, error: 'Every collaborator must have a valid username.' }
    if (seen.has(key)) return { ok: false, error: 'Duplicate collaborator listed.' }
    seen.add(key)
    const pct = row?.share_percent != null ? Number(row.share_percent) : Number(row?.share_bps) / 100
    const shareBps = Math.round(pct * 100)
    if (!Number.isFinite(shareBps) || shareBps <= 0 || shareBps > 10000) {
      return { ok: false, error: 'Each collaborator share must be between 0.01% and 100%.' }
    }
    const isLead = Boolean(row?.is_lead ?? row?.isLead)
    if (isLead) leadCount += 1
    totalBps += shareBps
    normalized.push({ user_id: userId, username, share_bps: shareBps, is_lead: isLead })
  }
  if (leadCount !== 1) {
    return { ok: false, error: 'Designate exactly one lead publisher.' }
  }
  if (totalBps !== 10000) {
    return { ok: false, error: `Collaborator shares must total 100% (currently ${(totalBps / 100).toFixed(2)}%).` }
  }
  return { ok: true, totalBps, normalized }
}

export function sanitizeDiscoverySurfaces(rawSurfaces) {
  if (!Array.isArray(rawSurfaces)) return ['showroom', 'vibes']
  const allowed = new Set(ALLOWED_DISCOVERY_SURFACES)
  const cleaned = [...new Set(rawSurfaces.map((s) => String(s || '').trim().toLowerCase()).filter((s) => allowed.has(s)))]
  return cleaned.length ? cleaned : ['showroom']
}

export function fmtNgn(value) {
  const num = Number(value || 0)
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: 'NGN',
      maximumFractionDigits: 0,
    }).format(num)
  } catch {
    return `₦${Math.round(num).toLocaleString()}`
  }
}

export function commissionLabel(bps = MONETIZATION_DEFAULT_COMMISSION_BPS) {
  const platformPct = (Math.max(0, Math.min(10000, Number(bps) || 0)) / 100)
  const creatorPct = 100 - platformPct
  const fmt = (n) => (Number.isInteger(n) ? `${n}%` : `${n.toFixed(1)}%`)
  return `${fmt(creatorPct)} creator / ${fmt(platformPct)} ChombuTar`
}
