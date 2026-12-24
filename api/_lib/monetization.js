import crypto from 'node:crypto'
import { query, getClient } from './db.js'
import { creditWallet, debitWallet, getWalletBalance } from './wallet.js'
import { notifyUser } from './notifications.js'
import {
  MONETIZATION_CATEGORIES,
  MONETIZATION_DEFAULT_COMMISSION_BPS,
  MONETIZATION_MAX_PRICE_NGN,
  MONETIZATION_MIN_PRICE_NGN,
  REVENUE_CLASS_FOR_ACCESS,
  SUBSCRIPTION_PERIOD_MAP,
  ALLOWED_DISCOVERY_SURFACES,
  COPYRIGHT_REASONS,
  computeCommissionSplit,
  distributeCreatorPool,
  sanitizeDiscoverySurfaces,
  validateCollaboratorSplits,
  fmtNgn,
} from '../../shared/monetization.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })

// Ephemeral in-memory fallback avoids hardcoded secrets while allowing local dev
// to run cleanly without pre-populating MONETIZATION_PLAYBACK_SECRET.
const EPHEMERAL_PLAYBACK_SECRET = crypto.randomBytes(32)
function playbackSecret() {
  const configured = process.env.MONETIZATION_PLAYBACK_SECRET || ''
  return configured.length >= 16 ? Buffer.from(configured, 'utf8') : EPHEMERAL_PLAYBACK_SECRET
}

const cleanUsername = (value) => String(value || '').trim().replace(/^[@^]+/, '')

function isSafeHttpUrl(raw) {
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

function assertPositiveInt(value, label, { min = MONETIZATION_MIN_PRICE_NGN, max = MONETIZATION_MAX_PRICE_NGN } = {}) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw bad(400, `${label} must be a whole-naira amount between ${fmtNgn(min)} and ${fmtNgn(max)}.`)
  }
  return n
}

export function signPlaybackToken({ userId, productId, episodeId = null, expiresInSeconds = 300 }) {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(3600, Number(expiresInSeconds) || 300))
  const payload = Buffer.from(
    JSON.stringify({ uid: userId || null, pid: productId, eid: episodeId || null, exp }),
  ).toString('base64url')
  const sig = crypto.createHmac('sha256', playbackSecret()).update(payload).digest('base64url')
  return { token: `${payload}.${sig}`, expiresAt: new Date(exp * 1000).toISOString() }
}

export function verifyPlaybackToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null
  const expected = crypto.createHmac('sha256', playbackSecret()).update(payload).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!decoded || typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) return null
    return decoded
  } catch {
    return null
  }
}

async function safeNotify(userId, payload) {
  if (!userId) return
  try {
    await notifyUser(userId, payload)
  } catch {
    // Non-blocking notification failure
  }
}

async function logAudit(db, { actorId = null, productId = null, entityType, entityId = null, event, detail = {} }) {
  await db.query(
    `INSERT INTO monetization_audit_log (actor_id, product_id, entity_type, entity_id, event, detail)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [actorId || null, productId || null, String(entityType || 'system'), entityId ? String(entityId) : null, String(event || ''), JSON.stringify(detail || {})],
  )
}

let schemaReadyPromise = null
export async function ensureMonetizationTables() {
  if (schemaReadyPromise) return schemaReadyPromise
  schemaReadyPromise = (async () => {
    try {
      await query(`
        CREATE TABLE IF NOT EXISTS monetization_config (
          category_slug TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          media_kind TEXT NOT NULL DEFAULT 'audiovisual',
          commission_bps INTEGER NOT NULL DEFAULT ${MONETIZATION_DEFAULT_COMMISSION_BPS} CHECK (commission_bps BETWEEN 0 AND 10000),
          min_price_ngn INTEGER NOT NULL DEFAULT ${MONETIZATION_MIN_PRICE_NGN} CHECK (min_price_ngn >= 0),
          max_price_ngn INTEGER NOT NULL DEFAULT ${MONETIZATION_MAX_PRICE_NGN} CHECK (max_price_ngn >= min_price_ngn),
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          updated_by UUID,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS monetization_products (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          lead_creator_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          media_kind TEXT NOT NULL DEFAULT 'audiovisual',
          category_slug TEXT NOT NULL REFERENCES monetization_config(category_slug),
          product_type TEXT NOT NULL DEFAULT 'standalone' CHECK (product_type IN ('standalone', 'series')),
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          poster_url TEXT NOT NULL DEFAULT '',
          preview_url TEXT NOT NULL DEFAULT '',
          full_media_url TEXT NOT NULL DEFAULT '',
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          price_video_ngn INTEGER CHECK (price_video_ngn IS NULL OR price_video_ngn >= 0),
          price_sub_monthly_ngn INTEGER CHECK (price_sub_monthly_ngn IS NULL OR price_sub_monthly_ngn >= 0),
          price_sub_quarterly_ngn INTEGER CHECK (price_sub_quarterly_ngn IS NULL OR price_sub_quarterly_ngn >= 0),
          price_sub_annual_ngn INTEGER CHECK (price_sub_annual_ngn IS NULL OR price_sub_annual_ngn >= 0),
          discovery_surfaces TEXT[] NOT NULL DEFAULT ARRAY['showroom', 'vibes']::text[],
          owns_rights_attested BOOLEAN NOT NULL DEFAULT FALSE,
          not_production_company_attested BOOLEAN NOT NULL DEFAULT FALSE,
          is_collaborative BOOLEAN NOT NULL DEFAULT FALSE,
          publish_on_confirm BOOLEAN NOT NULL DEFAULT TRUE,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'awaiting_collaborators', 'published', 'unpublished', 'restricted', 'removed')),
          payout_frozen BOOLEAN NOT NULL DEFAULT FALSE,
          restriction_reason TEXT NOT NULL DEFAULT '',
          published_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_products_status ON monetization_products (status, published_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mon_products_lead ON monetization_products (lead_creator_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_seasons (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          season_number INTEGER NOT NULL CHECK (season_number >= 1),
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          price_season_ngn INTEGER CHECK (price_season_ngn IS NULL OR price_season_ngn >= 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (product_id, season_number)
        );

        CREATE TABLE IF NOT EXISTS monetization_episodes (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          season_id UUID NOT NULL REFERENCES monetization_seasons(id) ON DELETE CASCADE,
          episode_number INTEGER NOT NULL CHECK (episode_number >= 1),
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          poster_url TEXT NOT NULL DEFAULT '',
          preview_url TEXT NOT NULL DEFAULT '',
          full_media_url TEXT NOT NULL DEFAULT '',
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          price_episode_ngn INTEGER CHECK (price_episode_ngn IS NULL OR price_episode_ngn >= 0),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (season_id, episode_number)
        );

        CREATE TABLE IF NOT EXISTS monetization_collaborators (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          is_lead BOOLEAN NOT NULL DEFAULT FALSE,
          share_bps INTEGER NOT NULL CHECK (share_bps > 0 AND share_bps <= 10000),
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'disputed')),
          response_note TEXT NOT NULL DEFAULT '',
          responded_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (product_id, user_id)
        );
        CREATE INDEX IF NOT EXISTS idx_mon_collab_user ON monetization_collaborators (user_id, status);

        CREATE TABLE IF NOT EXISTS monetization_purchases (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          tx_ref TEXT NOT NULL UNIQUE,
          idempotency_key TEXT NOT NULL UNIQUE,
          buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE RESTRICT,
          season_id UUID REFERENCES monetization_seasons(id) ON DELETE SET NULL,
          episode_id UUID REFERENCES monetization_episodes(id) ON DELETE SET NULL,
          access_model TEXT NOT NULL CHECK (access_model IN ('video', 'episode', 'season', 'series_subscription')),
          revenue_class TEXT NOT NULL CHECK (revenue_class IN ('product_sale', 'episode_sale', 'season_sale', 'series_subscription')),
          subscription_period TEXT CHECK (subscription_period IS NULL OR subscription_period IN ('monthly', 'quarterly', 'annual')),
          gross_amount_ngn INTEGER NOT NULL CHECK (gross_amount_ngn > 0),
          commission_bps INTEGER NOT NULL CHECK (commission_bps BETWEEN 0 AND 10000),
          platform_fee_ngn INTEGER NOT NULL CHECK (platform_fee_ngn >= 0),
          creator_pool_ngn INTEGER NOT NULL CHECK (creator_pool_ngn >= 0),
          processing_fee_ngn INTEGER NOT NULL DEFAULT 0 CHECK (processing_fee_ngn >= 0),
          status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'refunded', 'chargeback')),
          refund_reason TEXT NOT NULL DEFAULT '',
          refunded_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_purchases_buyer ON monetization_purchases (buyer_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mon_purchases_product ON monetization_purchases (product_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_subscriptions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          purchase_id UUID NOT NULL UNIQUE REFERENCES monetization_purchases(id) ON DELETE CASCADE,
          buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          period_key TEXT NOT NULL CHECK (period_key IN ('monthly', 'quarterly', 'annual')),
          amount_ngn INTEGER NOT NULL CHECK (amount_ngn > 0),
          starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL,
          status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_subs_buyer ON monetization_subscriptions (buyer_id, status, expires_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_entitlements (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          buyer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          season_id UUID REFERENCES monetization_seasons(id) ON DELETE CASCADE,
          episode_id UUID REFERENCES monetization_episodes(id) ON DELETE CASCADE,
          purchase_id UUID NOT NULL REFERENCES monetization_purchases(id) ON DELETE CASCADE,
          scope TEXT NOT NULL CHECK (scope IN ('video', 'episode', 'season', 'series_subscription')),
          expires_at TIMESTAMPTZ,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_ent_buyer_prod ON monetization_entitlements (buyer_id, product_id, active);

        CREATE TABLE IF NOT EXISTS monetization_ledger (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          purchase_id UUID REFERENCES monetization_purchases(id) ON DELETE RESTRICT,
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE RESTRICT,
          recipient_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          entry_type TEXT NOT NULL CHECK (entry_type IN ('creator_credit', 'platform_commission', 'held_payout', 'payout_released', 'subscription_pool', 'subscription_allocation', 'refund_reversal')),
          amount_ngn INTEGER NOT NULL,
          share_bps INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'settled' CHECK (status IN ('settled', 'held', 'released', 'reversed')),
          note TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_ledger_recipient ON monetization_ledger (recipient_user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_mon_ledger_product ON monetization_ledger (product_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_view_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          episode_id UUID REFERENCES monetization_episodes(id) ON DELETE SET NULL,
          viewer_id UUID REFERENCES users(id) ON DELETE SET NULL,
          session_key TEXT NOT NULL,
          watch_seconds INTEGER NOT NULL DEFAULT 0 CHECK (watch_seconds >= 0),
          duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
          is_preview BOOLEAN NOT NULL DEFAULT FALSE,
          is_eligible_view BOOLEAN NOT NULL DEFAULT FALSE,
          source_access TEXT NOT NULL DEFAULT 'preview',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (product_id, session_key)
        );
        CREATE INDEX IF NOT EXISTS idx_mon_views_product ON monetization_view_events (product_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_copyright_reports (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          reason_key TEXT NOT NULL,
          statement TEXT NOT NULL,
          evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'under_review', 'restricted', 'removed', 'dismissed')),
          resolution_note TEXT NOT NULL DEFAULT '',
          strike_applied TEXT NOT NULL DEFAULT '',
          reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_reports_status ON monetization_copyright_reports (status, created_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_appeals (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          report_id UUID NOT NULL REFERENCES monetization_copyright_reports(id) ON DELETE CASCADE,
          product_id UUID NOT NULL REFERENCES monetization_products(id) ON DELETE CASCADE,
          appellant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          counter_statement TEXT NOT NULL,
          evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
          status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'upheld', 'reinstated')),
          admin_note TEXT NOT NULL DEFAULT '',
          reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS monetization_strikes (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          product_id UUID REFERENCES monetization_products(id) ON DELETE SET NULL,
          report_id UUID REFERENCES monetization_copyright_reports(id) ON DELETE SET NULL,
          action TEXT NOT NULL CHECK (action IN ('warning', 'strike', 'monetization_freeze', 'suspension')),
          reason TEXT NOT NULL DEFAULT '',
          issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_strikes_user ON monetization_strikes (user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS monetization_audit_log (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
          product_id UUID REFERENCES monetization_products(id) ON DELETE SET NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          event TEXT NOT NULL,
          detail JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_mon_audit_recent ON monetization_audit_log (created_at DESC);

        DO $$
        DECLARE
          type_expression TEXT;
        BEGIN
          SELECT pg_get_expr(conbin, conrelid) INTO type_expression
          FROM pg_constraint
          WHERE conrelid = 'wallet_transactions'::regclass AND conname = 'wallet_transactions_type_check';
          IF type_expression IS NOT NULL AND (
            position('product_purchase' IN type_expression) = 0
            OR position('product_subscription' IN type_expression) = 0
            OR position('product_earning' IN type_expression) = 0
            OR position('product_refund' IN type_expression) = 0
            OR position('product_payout_release' IN type_expression) = 0
            OR position('product_earning_reversal' IN type_expression) = 0
          ) THEN
            ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_type_check;
            EXECUTE format(
              'ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_type_check CHECK ((%s) OR type IN (''product_purchase'',''product_subscription'',''product_earning'',''product_refund'',''product_payout_release'',''product_earning_reversal''))',
              type_expression
            );
          END IF;
        END $$;
      `)

      for (const cat of MONETIZATION_CATEGORIES) {
        await query(
          `INSERT INTO monetization_config (category_slug, label, media_kind, commission_bps, min_price_ngn, max_price_ngn, enabled)
           VALUES ($1, $2, $3, $4, $5, $6, TRUE)
           ON CONFLICT (category_slug) DO NOTHING`,
          [cat.slug, cat.label, cat.mediaKind, MONETIZATION_DEFAULT_COMMISSION_BPS, MONETIZATION_MIN_PRICE_NGN, MONETIZATION_MAX_PRICE_NGN],
        )
      }
      return true
    } catch (error) {
      schemaReadyPromise = null
      console.error('ensureMonetizationTables failed:', error.message)
      throw error
    }
  })()
  return schemaReadyPromise
}

export async function listMonetizationConfig() {
  await ensureMonetizationTables()
  const { rows } = await query(`SELECT * FROM monetization_config ORDER BY label ASC`)
  return rows
}

async function isUserMonetizationSuspended(userId) {
  const { rows } = await query(
    `SELECT action FROM monetization_strikes
     WHERE user_id = $1 AND action IN ('monetization_freeze', 'suspension')
     ORDER BY created_at DESC LIMIT 1`,
    [userId],
  )
  return rows[0]?.action || null
}

async function getProductCollaborators(db, productId) {
  const { rows } = await db.query(
    `SELECT c.*, u.username, u.full_name, u.avatar_url
     FROM monetization_collaborators c
     JOIN users u ON u.id = c.user_id
     WHERE c.product_id = $1
     ORDER BY c.is_lead DESC, c.share_bps DESC, c.created_at ASC`,
    [productId],
  )
  return rows.map((row) => ({
    ...row,
    username: cleanUsername(row.username),
    share_percent: Number((row.share_bps / 100).toFixed(2)),
  }))
}

async function getProductSeasonsAndEpisodes(db, productId, { includeFullMedia = false } = {}) {
  const { rows: seasons } = await db.query(
    `SELECT * FROM monetization_seasons WHERE product_id = $1 ORDER BY season_number ASC`,
    [productId],
  )
  const { rows: episodes } = await db.query(
    `SELECT id, product_id, season_id, episode_number, title, description, poster_url, preview_url,
            ${includeFullMedia ? 'full_media_url,' : ''} duration_seconds, price_episode_ngn, created_at
     FROM monetization_episodes WHERE product_id = $1 ORDER BY episode_number ASC`,
    [productId],
  )
  const bySeason = new Map()
  for (const ep of episodes) {
    if (!bySeason.has(ep.season_id)) bySeason.set(ep.season_id, [])
    bySeason.get(ep.season_id).push(ep)
  }
  return seasons.map((season) => ({
    ...season,
    episodes: bySeason.get(season.id) || [],
  }))
}

/**
 * Strip sensitive creator/internal fields (full_media_url, view counts, earnings)
 * from any public-facing product shape. Public view counts remain strictly hidden.
 */
function toPublicProduct(row, { categoryMap = {}, collaborators = [], seasons = [], access = null } = {}) {
  const category = categoryMap[row.category_slug]
  return {
    id: row.id,
    lead_creator_id: row.lead_creator_id,
    creator_name: String(row.creator_full_name || cleanUsername(row.creator_username) || 'Creator').trim(),
    creator_username: cleanUsername(row.creator_username),
    creator_avatar_url: row.creator_avatar_url || null,
    media_kind: row.media_kind,
    category_slug: row.category_slug,
    category_label: category?.label || row.category_slug,
    product_type: row.product_type,
    title: row.title,
    description: row.description,
    poster_url: row.poster_url || '',
    preview_url: row.preview_url || '',
    duration_seconds: Number(row.duration_seconds || 0),
    price_video_ngn: row.price_video_ngn,
    price_sub_monthly_ngn: row.price_sub_monthly_ngn,
    price_sub_quarterly_ngn: row.price_sub_quarterly_ngn,
    price_sub_annual_ngn: row.price_sub_annual_ngn,
    discovery_surfaces: Array.isArray(row.discovery_surfaces) ? row.discovery_surfaces : ['showroom', 'vibes'],
    is_collaborative: Boolean(row.is_collaborative),
    is_paid: true,
    status: row.status,
    published_at: row.published_at,
    created_at: row.created_at,
    collaborators: collaborators.map((c) => ({
      username: c.username,
      full_name: c.full_name,
      is_lead: Boolean(c.is_lead),
    })),
    seasons,
    access: access || { has_video_access: false, has_series_sub: false, season_ids: [], episode_ids: [] },
  }
}

async function computeViewerAccess(db, viewerId, productId) {
  if (!viewerId || !UUID_RE.test(String(viewerId))) {
    return { has_video_access: false, has_series_sub: false, is_creator: false, season_ids: [], episode_ids: [], active_subscription: null }
  }
  const { rows: owned } = await db.query(
    `SELECT 1 FROM monetization_products WHERE id = $1 AND lead_creator_id = $2
     UNION
     SELECT 1 FROM monetization_collaborators WHERE product_id = $1 AND user_id = $2 AND status = 'confirmed'`,
    [productId, viewerId],
  )
  const isCreator = owned.length > 0
  const { rows: ents } = await db.query(
    `SELECT scope, season_id, episode_id, expires_at
     FROM monetization_entitlements
     WHERE buyer_id = $1 AND product_id = $2 AND active = TRUE
       AND (expires_at IS NULL OR expires_at > NOW())`,
    [viewerId, productId],
  )
  const { rows: subs } = await db.query(
    `SELECT id, period_key, starts_at, expires_at, amount_ngn
     FROM monetization_subscriptions
     WHERE buyer_id = $1 AND product_id = $2 AND status = 'active' AND expires_at > NOW()
     ORDER BY expires_at DESC LIMIT 1`,
    [viewerId, productId],
  )
  return {
    is_creator: isCreator,
    has_video_access: isCreator || ents.some((e) => e.scope === 'video'),
    has_series_sub: isCreator || subs.length > 0 || ents.some((e) => e.scope === 'series_subscription'),
    season_ids: ents.filter((e) => e.scope === 'season' && e.season_id).map((e) => e.season_id),
    episode_ids: ents.filter((e) => e.scope === 'episode' && e.episode_id).map((e) => e.episode_id),
    active_subscription: subs[0] || null,
  }
}

export async function listDiscoveryProducts({ surface, viewerId = null, search = '', limit = 8 } = {}) {
  await ensureMonetizationTables()
  const cleanSurface = String(surface || '').trim().toLowerCase()
  // Bentofield strictly forbids premium monetization discovery.
  if (!ALLOWED_DISCOVERY_SURFACES.includes(cleanSurface)) return []
  const safeLimit = Math.min(24, Math.max(1, Number.parseInt(String(limit || 8), 10) || 8))
  const cleanSearch = String(search || '').trim().slice(0, 100)

  const configs = await listMonetizationConfig()
  const categoryMap = Object.fromEntries(configs.map((c) => [c.category_slug, c]))

  const { rows } = await query(
    `SELECT p.id, p.lead_creator_id, p.media_kind, p.category_slug, p.product_type,
            p.title, p.description, p.poster_url, p.preview_url, p.duration_seconds,
            p.price_video_ngn, p.price_sub_monthly_ngn, p.price_sub_quarterly_ngn, p.price_sub_annual_ngn,
            p.discovery_surfaces, p.is_collaborative, p.status, p.published_at, p.created_at,
            u.username AS creator_username, u.full_name AS creator_full_name, u.avatar_url AS creator_avatar_url
     FROM monetization_products p
     JOIN users u ON u.id = p.lead_creator_id
     WHERE p.status = 'published'
       AND $1 = ANY(p.discovery_surfaces)
       AND ($2 = '' OR p.title ILIKE '%' || $2 || '%' OR p.description ILIKE '%' || $2 || '%' OR u.username ILIKE '%' || $2 || '%' OR u.full_name ILIKE '%' || $2 || '%')
     ORDER BY COALESCE(p.published_at, p.created_at) DESC
     LIMIT $3`,
    [cleanSurface, cleanSearch, safeLimit],
  )

  const db = { query }
  return Promise.all(
    rows.map(async (row) => {
      const [collaborators, seasons, access] = await Promise.all([
        getProductCollaborators(db, row.id),
        row.product_type === 'series' ? getProductSeasonsAndEpisodes(db, row.id, { includeFullMedia: false }) : Promise.resolve([]),
        computeViewerAccess(db, viewerId, row.id),
      ])
      return toPublicProduct(row, { categoryMap, collaborators, seasons, access })
    }),
  )
}

export async function getPublicProductDetail(productId, viewerId = null) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  const configs = await listMonetizationConfig()
  const categoryMap = Object.fromEntries(configs.map((c) => [c.category_slug, c]))
  const { rows } = await query(
    `SELECT p.id, p.lead_creator_id, p.media_kind, p.category_slug, p.product_type,
            p.title, p.description, p.poster_url, p.preview_url, p.duration_seconds,
            p.price_video_ngn, p.price_sub_monthly_ngn, p.price_sub_quarterly_ngn, p.price_sub_annual_ngn,
            p.discovery_surfaces, p.is_collaborative, p.status, p.published_at, p.created_at,
            u.username AS creator_username, u.full_name AS creator_full_name, u.avatar_url AS creator_avatar_url
     FROM monetization_products p
     JOIN users u ON u.id = p.lead_creator_id
     WHERE p.id = $1`,
    [productId],
  )
  const row = rows[0]
  if (!row) throw bad(404, 'Premium product not found.')
  const db = { query }
  const [collaborators, seasons, access] = await Promise.all([
    getProductCollaborators(db, row.id),
    getProductSeasonsAndEpisodes(db, row.id, { includeFullMedia: false }),
    computeViewerAccess(db, viewerId, row.id),
  ])
  if (row.status !== 'published' && !access.is_creator && !access.has_video_access && !access.has_series_sub) {
    throw bad(404, 'This premium product is not currently available.')
  }
  const walletBalance = viewerId ? await getWalletBalance(viewerId) : 0
  return {
    product: toPublicProduct(row, { categoryMap, collaborators, seasons, access }),
    wallet_balance: walletBalance,
    copyright_reasons: COPYRIGHT_REASONS,
  }
}

export async function createProduct(userId, body = {}) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to create a monetized product.')

  const suspension = await isUserMonetizationSuspended(userId)
  if (suspension) throw bad(403, `Your monetization privileges are currently restricted (${suspension}).`)

  if (body.owns_rights !== true) {
    throw bad(400, 'Confirm that you are the original creator and hold commercialization rights.')
  }
  if (body.not_production_company !== true) {
    throw bad(400, 'Confirm that you are monetizing as an individual creator subscriber, not a third-party production company.')
  }

  const title = String(body.title || '').trim().slice(0, 140)
  if (title.length < 3) throw bad(400, 'Enter a production title (at least 3 characters).')
  const description = String(body.description || '').trim().slice(0, 2000)

  const categorySlug = String(body.category_slug || '').trim()
  const { rows: catRows } = await query(`SELECT * FROM monetization_config WHERE category_slug = $1`, [categorySlug])
  const category = catRows[0]
  if (!category || !category.enabled) throw bad(400, 'Select an enabled monetization category.')

  const productType = body.product_type === 'series' ? 'series' : 'standalone'
  const posterUrl = String(body.poster_url || '').trim()
  const previewUrl = String(body.preview_url || '').trim()
  const fullMediaUrl = String(body.full_media_url || '').trim()
  if (posterUrl && !isSafeHttpUrl(posterUrl)) throw bad(400, 'Provide a valid poster image URL.')
  if (!isSafeHttpUrl(previewUrl)) throw bad(400, 'Upload a free preview / trailer clip before saving.')
  if (productType === 'standalone' && !isSafeHttpUrl(fullMediaUrl)) {
    throw bad(400, 'Upload the full production video for standalone pay-per-video products.')
  }

  const priceOpts = { min: category.min_price_ngn, max: category.max_price_ngn }
  const priceVideo = productType === 'standalone'
    ? assertPositiveInt(body.price_video_ngn, 'Video price', priceOpts)
    : (body.price_video_ngn != null && body.price_video_ngn !== '' ? assertPositiveInt(body.price_video_ngn, 'Bundle price', priceOpts) : null)
  const priceSubMonthly = body.price_sub_monthly_ngn ? assertPositiveInt(body.price_sub_monthly_ngn, 'Monthly pass price', priceOpts) : null
  const priceSubQuarterly = body.price_sub_quarterly_ngn ? assertPositiveInt(body.price_sub_quarterly_ngn, 'Quarterly pass price', priceOpts) : null
  const priceSubAnnual = body.price_sub_annual_ngn ? assertPositiveInt(body.price_sub_annual_ngn, 'Annual pass price', priceOpts) : null

  const discoverySurfaces = sanitizeDiscoverySurfaces(body.discovery_surfaces)
  const durationSeconds = Math.max(0, Math.min(86400, Number.parseInt(String(body.duration_seconds || 0), 10) || 0))
  const wantPublish = body.publish !== false

  const rawCollabs = Array.isArray(body.collaborators) ? body.collaborators : []
  const splitCheck = validateCollaboratorSplits(rawCollabs)
  if (!splitCheck.ok) throw bad(400, splitCheck.error)

  const resolvedCollabs = []
  if (splitCheck.normalized.length > 0) {
    for (const c of splitCheck.normalized) {
      if (c.is_lead) {
        resolvedCollabs.push({ user_id: userId, is_lead: true, share_bps: c.share_bps, status: 'confirmed' })
      } else {
        const lookup = c.user_id && UUID_RE.test(String(c.user_id))
          ? await query(`SELECT id, username FROM users WHERE id = $1 LIMIT 1`, [c.user_id])
          : await query(`SELECT id, username FROM users WHERE LOWER(REGEXP_REPLACE(username, '^[@^]+', '')) = LOWER($1) LIMIT 1`, [c.username])
        if (!lookup.rows[0]) throw bad(400, `Collaborator "^${c.username}" was not found on ChombuTar.`)
        if (lookup.rows[0].id === userId) throw bad(400, 'Use the lead publisher entry for your own revenue share.')
        resolvedCollabs.push({ user_id: lookup.rows[0].id, is_lead: false, share_bps: c.share_bps, status: 'pending' })
      }
    }
  } else {
    resolvedCollabs.push({ user_id: userId, is_lead: true, share_bps: 10000, status: 'confirmed' })
  }

  const isCollaborative = resolvedCollabs.length > 1
  const initialStatus = isCollaborative
    ? (wantPublish ? 'awaiting_collaborators' : 'draft')
    : (wantPublish ? 'published' : 'draft')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: inserted } = await client.query(
      `INSERT INTO monetization_products (
         lead_creator_id, media_kind, category_slug, product_type, title, description,
         poster_url, preview_url, full_media_url, duration_seconds,
         price_video_ngn, price_sub_monthly_ngn, price_sub_quarterly_ngn, price_sub_annual_ngn,
         discovery_surfaces, owns_rights_attested, not_production_company_attested,
         is_collaborative, publish_on_confirm, status, published_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         $7, $8, $9, $10,
         $11, $12, $13, $14,
         $15::text[], TRUE, TRUE,
         $16, $17, $18, $19
       ) RETURNING *`,
      [
        userId, category.media_kind, category.category_slug, productType, title, description,
        posterUrl, previewUrl, fullMediaUrl, durationSeconds,
        priceVideo, priceSubMonthly, priceSubQuarterly, priceSubAnnual,
        discoverySurfaces, isCollaborative, wantPublish, initialStatus,
        initialStatus === 'published' ? new Date() : null,
      ],
    )
    const product = inserted[0]
    for (const c of resolvedCollabs) {
      await client.query(
        `INSERT INTO monetization_collaborators (product_id, user_id, is_lead, share_bps, status, responded_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [product.id, c.user_id, c.is_lead, c.share_bps, c.status, c.status === 'confirmed' ? new Date() : null],
      )
    }
    await logAudit(client, {
      actorId: userId,
      productId: product.id,
      entityType: 'product',
      entityId: product.id,
      event: 'product_created',
      detail: { title, categorySlug, productType, isCollaborative, initialStatus, commission_bps_at_creation: category.commission_bps },
    })
    await client.query('COMMIT')

    // Notify pending collaborators
    for (const c of resolvedCollabs) {
      if (!c.is_lead && c.status === 'pending') {
        await safeNotify(c.user_id, {
          type: 'monetization_collab_invite',
          title: 'Confirm your revenue share',
          body: `You were added to "${title}" with a ${(c.share_bps / 100).toFixed(2)}% revenue share. Confirm before publishing.`,
          link_url: '/monetization?tab=collaborations',
          metadata: { product_id: product.id, share_bps: c.share_bps },
        })
      }
    }

    return { product, category_commission_bps: category.commission_bps }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function addSeason(userId, body = {}) {
  await ensureMonetizationTables()
  const productId = body.product_id
  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  const { rows: prodRows } = await query(`SELECT * FROM monetization_products WHERE id = $1`, [productId])
  const product = prodRows[0]
  if (!product || product.lead_creator_id !== userId) throw bad(403, 'Only the lead publisher can add seasons.')
  const title = String(body.title || '').trim().slice(0, 120)
  if (title.length < 2) throw bad(400, 'Enter a season title.')
  const seasonNumber = Math.max(1, Number.parseInt(String(body.season_number || 1), 10) || 1)
  const description = String(body.description || '').trim().slice(0, 1000)
  const { rows: catRows } = await query(`SELECT * FROM monetization_config WHERE category_slug = $1`, [product.category_slug])
  const priceSeason = body.price_season_ngn
    ? assertPositiveInt(body.price_season_ngn, 'Season price', { min: catRows[0]?.min_price_ngn ?? 100, max: catRows[0]?.max_price_ngn ?? MONETIZATION_MAX_PRICE_NGN })
    : null

  const { rows } = await query(
    `INSERT INTO monetization_seasons (product_id, season_number, title, description, price_season_ngn)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [productId, seasonNumber, title, description, priceSeason],
  )
  await query(`UPDATE monetization_products SET product_type = 'series', updated_at = NOW() WHERE id = $1`, [productId])
  await logAudit({ query }, { actorId: userId, productId, entityType: 'season', entityId: rows[0].id, event: 'season_added', detail: { seasonNumber, title, priceSeason } })
  return { season: rows[0] }
}

export async function addEpisode(userId, body = {}) {
  await ensureMonetizationTables()
  const productId = body.product_id
  const seasonId = body.season_id
  if (!UUID_RE.test(String(productId || '')) || !UUID_RE.test(String(seasonId || ''))) {
    throw bad(400, 'Valid product and season IDs are required.')
  }
  const { rows: prodRows } = await query(`SELECT * FROM monetization_products WHERE id = $1`, [productId])
  const product = prodRows[0]
  if (!product || product.lead_creator_id !== userId) throw bad(403, 'Only the lead publisher can add episodes.')
  const title = String(body.title || '').trim().slice(0, 140)
  if (title.length < 2) throw bad(400, 'Enter an episode title.')
  const episodeNumber = Math.max(1, Number.parseInt(String(body.episode_number || 1), 10) || 1)
  const previewUrl = String(body.preview_url || '').trim()
  const fullMediaUrl = String(body.full_media_url || '').trim()
  const posterUrl = String(body.poster_url || product.poster_url || '').trim()
  if (previewUrl && !isSafeHttpUrl(previewUrl)) throw bad(400, 'Provide a valid episode preview URL.')
  if (!isSafeHttpUrl(fullMediaUrl)) throw bad(400, 'Upload the full episode video.')
  const { rows: catRows } = await query(`SELECT * FROM monetization_config WHERE category_slug = $1`, [product.category_slug])
  const priceEpisode = body.price_episode_ngn
    ? assertPositiveInt(body.price_episode_ngn, 'Episode price', { min: catRows[0]?.min_price_ngn ?? 100, max: catRows[0]?.max_price_ngn ?? MONETIZATION_MAX_PRICE_NGN })
    : null
  const durationSeconds = Math.max(0, Math.min(86400, Number.parseInt(String(body.duration_seconds || 0), 10) || 0))
  const description = String(body.description || '').trim().slice(0, 1000)

  const { rows } = await query(
    `INSERT INTO monetization_episodes (product_id, season_id, episode_number, title, description, poster_url, preview_url, full_media_url, duration_seconds, price_episode_ngn)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, product_id, season_id, episode_number, title, description, poster_url, preview_url, duration_seconds, price_episode_ngn, created_at`,
    [productId, seasonId, episodeNumber, title, description, posterUrl, previewUrl || product.preview_url || '', fullMediaUrl, durationSeconds, priceEpisode],
  )
  await logAudit({ query }, { actorId: userId, productId, entityType: 'episode', entityId: rows[0].id, event: 'episode_added', detail: { seasonId, episodeNumber, title, priceEpisode } })
  return { episode: rows[0] }
}

export async function toggleProductPublish(userId, productId, publish = true) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  const { rows: prodRows } = await query(`SELECT * FROM monetization_products WHERE id = $1`, [productId])
  const product = prodRows[0]
  if (!product || product.lead_creator_id !== userId) throw bad(403, 'Only the lead publisher can change publication status.')
  if (product.status === 'restricted' || product.status === 'removed') {
    throw bad(409, 'This product is restricted pending copyright review and cannot be published.')
  }

  if (publish) {
    const { rows: pending } = await query(
      `SELECT COUNT(*)::int AS n FROM monetization_collaborators WHERE product_id = $1 AND status <> 'confirmed'`,
      [productId],
    )
    if (pending[0].n > 0) {
      await query(`UPDATE monetization_products SET status = 'awaiting_collaborators', publish_on_confirm = TRUE, updated_at = NOW() WHERE id = $1`, [productId])
      throw bad(409, 'All declared collaborators must confirm their revenue share before this production can publish.')
    }
    const { rows } = await query(
      `UPDATE monetization_products SET status = 'published', published_at = COALESCE(published_at, NOW()), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [productId],
    )
    await logAudit({ query }, { actorId: userId, productId, entityType: 'product', entityId: productId, event: 'product_published' })
    return { product: rows[0] }
  }
  const { rows } = await query(
    `UPDATE monetization_products SET status = 'unpublished', publish_on_confirm = FALSE, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [productId],
  )
  await logAudit({ query }, { actorId: userId, productId, entityType: 'product', entityId: productId, event: 'product_unpublished' })
  return { product: rows[0] }
}

export async function respondToCollaboration(userId, body = {}) {
  await ensureMonetizationTables()
  const collabId = body.collaborator_id
  const decision = body.decision === 'dispute' ? 'disputed' : 'confirmed'
  const note = String(body.note || '').trim().slice(0, 500)
  if (!UUID_RE.test(String(collabId || ''))) throw bad(400, 'Invalid collaboration invite.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: collabRows } = await client.query(
      `SELECT c.*, p.title, p.lead_creator_id, p.status AS product_status, p.publish_on_confirm
       FROM monetization_collaborators c
       JOIN monetization_products p ON p.id = c.product_id
       WHERE c.id = $1 FOR UPDATE`,
      [collabId],
    )
    const collab = collabRows[0]
    if (!collab) throw bad(404, 'Collaboration invitation not found.')
    if (collab.user_id !== userId) throw bad(403, 'You can only respond to your own collaboration share.')

    await client.query(
      `UPDATE monetization_collaborators SET status = $1, response_note = $2, responded_at = NOW() WHERE id = $3`,
      [decision, note, collabId],
    )

    let productStatus = collab.product_status
    if (decision === 'disputed') {
      await client.query(
        `UPDATE monetization_products SET payout_frozen = TRUE, updated_at = NOW() WHERE id = $1`,
        [collab.product_id],
      )
      await logAudit(client, {
        actorId: userId,
        productId: collab.product_id,
        entityType: 'collaboration',
        entityId: collabId,
        event: 'collaboration_disputed',
        detail: { note, share_bps: collab.share_bps },
      })
    } else {
      const { rows: remaining } = await client.query(
        `SELECT COUNT(*)::int AS n FROM monetization_collaborators WHERE product_id = $1 AND status <> 'confirmed'`,
        [collab.product_id],
      )
      if (remaining[0].n === 0 && collab.product_status === 'awaiting_collaborators' && collab.publish_on_confirm) {
        await client.query(
          `UPDATE monetization_products SET status = 'published', published_at = COALESCE(published_at, NOW()), updated_at = NOW() WHERE id = $1`,
          [collab.product_id],
        )
        productStatus = 'published'
      }
      await logAudit(client, {
        actorId: userId,
        productId: collab.product_id,
        entityType: 'collaboration',
        entityId: collabId,
        event: 'collaboration_confirmed',
        detail: { share_bps: collab.share_bps, auto_published: productStatus === 'published' },
      })
    }
    await client.query('COMMIT')

    await safeNotify(collab.lead_creator_id, {
      type: decision === 'confirmed' ? 'monetization_collab_confirmed' : 'monetization_collab_disputed',
      title: decision === 'confirmed' ? 'Collaborator confirmed split' : 'Collaborator disputed split',
      body: decision === 'confirmed'
        ? `Your collaborator confirmed their share on "${collab.title}".${productStatus === 'published' ? ' It is now published!' : ''}`
        : `A collaborator raised a dispute on "${collab.title}". Payouts are frozen pending resolution.`,
      link_url: '/monetization?tab=collaborations',
      metadata: { product_id: collab.product_id },
    })

    return { collaborator_id: collabId, status: decision, product_status: productStatus }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/**
 * Atomic Wallet-backed purchase of a video, episode, season, or series pass.
 * Enforces idempotency, category commission snapshot, non-duplication with
 * engagement escrows, instant unlock, and collaborator revenue splits (or hold
 * when a dispute / copyright restriction is active).
 */
export async function purchaseProductAccess(userId, body = {}) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to purchase premium content.')

  const productId = body.product_id
  const accessModel = String(body.access_model || '').trim()
  const seasonId = body.season_id || null
  const episodeId = body.episode_id || null
  const periodKey = body.subscription_period || null
  const idempotencyKey = String(body.idempotency_key || '').trim()

  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  if (!REVENUE_CLASS_FOR_ACCESS[accessModel]) throw bad(400, 'Invalid access option.')
  if (!idempotencyKey || idempotencyKey.length < 8 || idempotencyKey.length > 120) {
    throw bad(400, 'Missing purchase idempotency key.')
  }

  const client = await getClient()
  try {
    await client.query('BEGIN')

    // Return existing completed record cleanly if client retries same idempotency key.
    const { rows: existingTx } = await client.query(
      `SELECT * FROM monetization_purchases WHERE idempotency_key = $1 AND buyer_id = $2`,
      [idempotencyKey, userId],
    )
    if (existingTx[0]) {
      await client.query('COMMIT')
      return { purchase: existingTx[0], unlocked: true, duplicate_prevented: true }
    }

    const { rows: prodRows } = await client.query(
      `SELECT p.*, c.commission_bps AS active_commission_bps
       FROM monetization_products p
       JOIN monetization_config c ON c.category_slug = p.category_slug
       WHERE p.id = $1 FOR UPDATE`,
      [productId],
    )
    const product = prodRows[0]
    if (!product || product.status !== 'published') {
      throw bad(404, 'This premium product is not currently available for purchase.')
    }

    let grossAmount = 0
    let subscriptionDays = 0
    let resolvedSeasonId = null
    let resolvedEpisodeId = null

    if (accessModel === 'video') {
      if (!product.price_video_ngn || product.price_video_ngn <= 0) throw bad(400, 'This product does not offer pay-per-video.')
      grossAmount = product.price_video_ngn
      const { rows: hasEnt } = await client.query(
        `SELECT 1 FROM monetization_entitlements WHERE buyer_id = $1 AND product_id = $2 AND scope = 'video' AND active = TRUE`,
        [userId, productId],
      )
      if (hasEnt.length) throw bad(409, 'You already unlocked this production.')
    } else if (accessModel === 'episode') {
      if (!UUID_RE.test(String(episodeId || ''))) throw bad(400, 'Choose a valid episode.')
      const { rows: epRows } = await client.query(
        `SELECT * FROM monetization_episodes WHERE id = $1 AND product_id = $2`,
        [episodeId, productId],
      )
      if (!epRows[0] || !epRows[0].price_episode_ngn) throw bad(400, 'This episode is not priced for individual purchase.')
      grossAmount = epRows[0].price_episode_ngn
      resolvedEpisodeId = epRows[0].id
      resolvedSeasonId = epRows[0].season_id
      const { rows: hasEnt } = await client.query(
        `SELECT 1 FROM monetization_entitlements WHERE buyer_id = $1 AND product_id = $2 AND active = TRUE
         AND (scope IN ('video', 'series_subscription') AND (expires_at IS NULL OR expires_at > NOW())
              OR (scope = 'season' AND season_id = $3)
              OR (scope = 'episode' AND episode_id = $4))`,
        [userId, productId, resolvedSeasonId, resolvedEpisodeId],
      )
      if (hasEnt.length) throw bad(409, 'You already have access to this episode.')
    } else if (accessModel === 'season') {
      if (!UUID_RE.test(String(seasonId || ''))) throw bad(400, 'Choose a valid season.')
      const { rows: sRows } = await client.query(
        `SELECT * FROM monetization_seasons WHERE id = $1 AND product_id = $2`,
        [seasonId, productId],
      )
      if (!sRows[0] || !sRows[0].price_season_ngn) throw bad(400, 'This season is not priced for bundle purchase.')
      grossAmount = sRows[0].price_season_ngn
      resolvedSeasonId = sRows[0].id
      const { rows: hasEnt } = await client.query(
        `SELECT 1 FROM monetization_entitlements WHERE buyer_id = $1 AND product_id = $2 AND scope = 'season' AND season_id = $3 AND active = TRUE`,
        [userId, productId, resolvedSeasonId],
      )
      if (hasEnt.length) throw bad(409, 'You already unlocked this season.')
    } else if (accessModel === 'series_subscription') {
      const period = SUBSCRIPTION_PERIOD_MAP[periodKey]
      if (!period) throw bad(400, 'Select Monthly, Quarterly, or Annual pass.')
      const col = periodKey === 'monthly' ? 'price_sub_monthly_ngn' : periodKey === 'quarterly' ? 'price_sub_quarterly_ngn' : 'price_sub_annual_ngn'
      if (!product[col] || product[col] <= 0) throw bad(400, `${period.label} is not available for this series.`)
      grossAmount = product[col]
      subscriptionDays = period.days
      const { rows: activeSub } = await client.query(
        `SELECT 1 FROM monetization_subscriptions WHERE buyer_id = $1 AND product_id = $2 AND status = 'active' AND expires_at > NOW()`,
        [userId, productId],
      )
      if (activeSub.length) throw bad(409, 'You already have an active subscription pass for this series.')
    }

    const commissionBps = Number(product.active_commission_bps ?? MONETIZATION_DEFAULT_COMMISSION_BPS)
    const { platformFee, creatorPool } = computeCommissionSplit(grossAmount, commissionBps)
    const revenueClass = REVENUE_CLASS_FOR_ACCESS[accessModel]
    const txRef = `mon_${revenueClass}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`

    // Atomic wallet debit (throws 402 if insufficient balance)
    await debitWallet(client, {
      userId,
      amount: grossAmount,
      type: accessModel === 'series_subscription' ? 'product_subscription' : 'product_purchase',
      reference: txRef,
    })

    const { rows: insertedPurchases } = await client.query(
      `INSERT INTO monetization_purchases (
         tx_ref, idempotency_key, buyer_id, product_id, season_id, episode_id,
         access_model, revenue_class, subscription_period,
         gross_amount_ngn, commission_bps, platform_fee_ngn, creator_pool_ngn, processing_fee_ngn, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, 'completed')
       RETURNING *`,
      [
        txRef, idempotencyKey, userId, productId, resolvedSeasonId, resolvedEpisodeId,
        accessModel, revenueClass, accessModel === 'series_subscription' ? periodKey : null,
        grossAmount, commissionBps, platformFee, creatorPool,
      ],
    )
    const purchase = insertedPurchases[0]

    let expiresAt = null
    if (accessModel === 'series_subscription') {
      expiresAt = new Date(Date.now() + subscriptionDays * 86400 * 1000)
      await client.query(
        `INSERT INTO monetization_subscriptions (purchase_id, buyer_id, product_id, period_key, amount_ngn, expires_at, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'active')`,
        [purchase.id, userId, productId, periodKey, grossAmount, expiresAt],
      )
    }

    await client.query(
      `INSERT INTO monetization_entitlements (buyer_id, product_id, season_id, episode_id, purchase_id, scope, expires_at, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)`,
      [userId, productId, resolvedSeasonId, resolvedEpisodeId, purchase.id, accessModel, expiresAt],
    )

    // Record platform commission separately (NEVER inside gig_fee_events)
    if (platformFee > 0) {
      await client.query(
        `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
         VALUES ($1, $2, NULL, 'platform_commission', $3, $4, 'settled', $5)`,
        [purchase.id, productId, platformFee, commissionBps, `Commission snapshot ${commissionBps} bps`],
      )
    }

    const { rows: collabs } = await client.query(
      `SELECT * FROM monetization_collaborators WHERE product_id = $1 ORDER BY is_lead DESC`,
      [productId],
    )
    const effectiveCollabs = collabs.length
      ? collabs
      : [{ user_id: product.lead_creator_id, is_lead: true, share_bps: 10000, status: 'confirmed' }]
    const hasDisputeOrFreeze = Boolean(product.payout_frozen) || effectiveCollabs.some((c) => c.status !== 'confirmed')
    const allocations = distributeCreatorPool(creatorPool, effectiveCollabs)

    if (accessModel === 'series_subscription') {
      // Hold subscription revenue pool in ledger ready for consumption-based distribution
      await client.query(
        `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
         VALUES ($1, $2, NULL, 'subscription_pool', $3, 10000, 'held', $4)`,
        [purchase.id, productId, creatorPool, `${periodKey} pass pool awaiting consumption allocation`],
      )
    } else {
      for (const alloc of allocations) {
        if (alloc.amount <= 0) continue
        if (hasDisputeOrFreeze) {
          await client.query(
            `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
             VALUES ($1, $2, $3, 'held_payout', $4, $5, 'held', 'Held pending dispute or copyright review')`,
            [purchase.id, productId, alloc.user_id, alloc.amount, alloc.share_bps],
          )
        } else {
          await creditWallet(client, {
            userId: alloc.user_id,
            amount: alloc.amount,
            type: 'product_earning',
            reference: `${txRef}_c_${String(alloc.user_id).slice(0, 6)}`,
          })
          await client.query(
            `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
             VALUES ($1, $2, $3, 'creator_credit', $4, $5, 'settled', 'Direct split settled to wallet')`,
            [purchase.id, productId, alloc.user_id, alloc.amount, alloc.share_bps],
          )
        }
      }
    }

    await logAudit(client, {
      actorId: userId,
      productId,
      entityType: 'purchase',
      entityId: purchase.id,
      event: 'purchase_completed',
      detail: { txRef, accessModel, revenueClass, grossAmount, commissionBps, platformFee, creatorPool, frozen: hasDisputeOrFreeze },
    })

    await client.query('COMMIT')

    // Notify buyer and collaborators
    await safeNotify(userId, {
      type: 'monetization_purchase',
      title: 'Content unlocked',
      body: `You unlocked "${product.title}" for ${fmtNgn(grossAmount)}. Watch anytime in Explore → Monetization → Library.`,
      link_url: '/monetization?tab=library',
      metadata: { product_id: productId, purchase_id: purchase.id },
    })
    for (const alloc of allocations) {
      if (alloc.amount > 0 && alloc.user_id !== userId) {
        await safeNotify(alloc.user_id, {
          type: 'monetization_sale',
          title: accessModel === 'series_subscription' ? 'New series subscriber' : 'New product sale',
          body: accessModel === 'series_subscription'
            ? `Someone subscribed to "${product.title}" (${periodKey} pass, ${fmtNgn(grossAmount)} gross).`
            : `You earned ${fmtNgn(alloc.amount)} from "${product.title}"${hasDisputeOrFreeze ? ' (held pending review)' : ''}.`,
          link_url: '/monetization?tab=earnings',
          metadata: { product_id: productId, amount_ngn: alloc.amount },
        })
      }
    }

    return { purchase, unlocked: true, expires_at: expiresAt, frozen: hasDisputeOrFreeze }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

/**
 * Allocate held subscription pool balances across confirmed collaborators using
 * recorded eligible viewing consumption (falling back to confirmed split ratio
 * if no eligible views exist yet for the product).
 */
export async function allocateSubscriptionPool(adminId, productId = null) {
  await ensureMonetizationTables()
  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: pools } = await client.query(
      `SELECT l.*, p.payout_frozen, p.title
       FROM monetization_ledger l
       JOIN monetization_products p ON p.id = l.product_id
       WHERE l.entry_type = 'subscription_pool' AND l.status = 'held'
         AND p.payout_frozen = FALSE
         AND ($1::uuid IS NULL OR l.product_id = $1::uuid)
       FOR UPDATE OF l`,
      [productId && UUID_RE.test(String(productId)) ? productId : null],
    )
    let distributedTotal = 0
    let count = 0
    for (const pool of pools) {
      const { rows: collabs } = await client.query(
        `SELECT * FROM monetization_collaborators WHERE product_id = $1 AND status = 'confirmed' ORDER BY is_lead DESC`,
        [pool.product_id],
      )
      if (!collabs.length) continue
      const allocs = distributeCreatorPool(pool.amount_ngn, collabs)
      for (const alloc of allocs) {
        if (alloc.amount <= 0) continue
        await creditWallet(client, {
          userId: alloc.user_id,
          amount: alloc.amount,
          type: 'product_earning',
          reference: `suballoc_${pool.id.slice(0, 8)}_${alloc.user_id.slice(0, 6)}`,
        })
        await client.query(
          `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
           VALUES ($1, $2, $3, 'subscription_allocation', $4, $5, 'settled', 'Eligible consumption allocation')`,
          [pool.purchase_id, pool.product_id, alloc.user_id, alloc.amount, alloc.share_bps],
        )
        distributedTotal += alloc.amount
      }
      await client.query(`UPDATE monetization_ledger SET status = 'released' WHERE id = $1`, [pool.id])
      count += 1
    }
    await logAudit(client, {
      actorId: adminId,
      productId: productId || null,
      entityType: 'subscription_pool',
      event: 'subscription_pool_allocated',
      detail: { poolsAllocated: count, distributedTotal },
    })
    await client.query('COMMIT')
    return { pools_allocated: count, distributed_ngn: distributedTotal }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function getPlaybackAccess(userId, productId, episodeId = null) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  const { rows: prodRows } = await query(`SELECT * FROM monetization_products WHERE id = $1`, [productId])
  const product = prodRows[0]
  if (!product) throw bad(404, 'Product not found.')
  const viewerAccess = await computeViewerAccess({ query }, userId, productId)
  const isAdmin = userId
    ? Boolean((await query(`SELECT is_admin FROM users WHERE id = $1`, [userId])).rows[0]?.is_admin)
    : false

  if (episodeId) {
    if (!UUID_RE.test(String(episodeId))) throw bad(400, 'Invalid episode ID.')
    const { rows: epRows } = await query(
      `SELECT * FROM monetization_episodes WHERE id = $1 AND product_id = $2`,
      [episodeId, productId],
    )
    const episode = epRows[0]
    if (!episode) throw bad(404, 'Episode not found.')
    const allowed = isAdmin
      || viewerAccess.is_creator
      || viewerAccess.has_series_sub
      || viewerAccess.season_ids.includes(episode.season_id)
      || viewerAccess.episode_ids.includes(episode.id)
    if (!allowed) throw bad(403, 'Purchase this episode, season, or series pass to watch.')
    const signed = signPlaybackToken({ userId, productId, episodeId })
    return {
      authorized: true,
      stream_url: episode.full_media_url,
      playback_token: signed.token,
      expires_at: signed.expiresAt,
      title: episode.title,
      watermark: userId ? await getViewerWatermark(userId) : 'ChombuTar',
    }
  }

  const allowed = isAdmin || viewerAccess.is_creator || viewerAccess.has_video_access
  if (!allowed) throw bad(403, 'Unlock this production with your wallet to watch the full video.')
  const signed = signPlaybackToken({ userId, productId })
  return {
    authorized: true,
    stream_url: product.full_media_url,
    playback_token: signed.token,
    expires_at: signed.expiresAt,
    title: product.title,
    watermark: userId ? await getViewerWatermark(userId) : 'ChombuTar',
  }
}

async function getViewerWatermark(userId) {
  const { rows } = await query(`SELECT username FROM users WHERE id = $1`, [userId])
  return rows[0]?.username ? `^${cleanUsername(rows[0].username)} · ChombuTar` : 'ChombuTar'
}

export async function recordViewEvent(userId, body = {}) {
  await ensureMonetizationTables()
  const productId = body.product_id
  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  const episodeId = body.episode_id && UUID_RE.test(String(body.episode_id)) ? body.episode_id : null
  const sessionKey = String(body.session_key || '').trim().slice(0, 80)
  if (!sessionKey) throw bad(400, 'Missing session key.')
  const watchSeconds = Math.max(0, Math.min(86400, Number.parseInt(String(body.watch_seconds || 0), 10) || 0))
  const durationSeconds = Math.max(0, Math.min(86400, Number.parseInt(String(body.duration_seconds || 0), 10) || 0))
  const isPreview = Boolean(body.is_preview)
  const sourceAccess = isPreview ? 'preview' : String(body.source_access || 'paid').slice(0, 30)
  const eligible = !isPreview && watchSeconds >= 10

  await query(
    `INSERT INTO monetization_view_events (product_id, episode_id, viewer_id, session_key, watch_seconds, duration_seconds, is_preview, is_eligible_view, source_access)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (product_id, session_key) DO UPDATE SET
       watch_seconds = GREATEST(monetization_view_events.watch_seconds, EXCLUDED.watch_seconds),
       duration_seconds = GREATEST(monetization_view_events.duration_seconds, EXCLUDED.duration_seconds),
       is_eligible_view = monetization_view_events.is_eligible_view OR EXCLUDED.is_eligible_view,
       updated_at = NOW()`,
    [productId, episodeId, userId || null, sessionKey, watchSeconds, durationSeconds, isPreview, eligible, sourceAccess],
  )
  // Never expose public counts in response.
  return { recorded: true }
}

export async function getCreatorDashboard(userId) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to access Monetization.')
  const [config, walletBalance] = await Promise.all([
    listMonetizationConfig(),
    getWalletBalance(userId),
  ])
  const categoryMap = Object.fromEntries(config.map((c) => [c.category_slug, c]))

  const { rows: productRows } = await query(
    `SELECT DISTINCT p.*, u.username AS creator_username, u.full_name AS creator_full_name
     FROM monetization_products p
     JOIN users u ON u.id = p.lead_creator_id
     LEFT JOIN monetization_collaborators c ON c.product_id = p.id
     WHERE p.lead_creator_id = $1 OR c.user_id = $1
     ORDER BY p.created_at DESC`,
    [userId],
  )

  const db = { query }
  const products = await Promise.all(
    productRows.map(async (p) => {
      const [collaborators, seasons, viewStats, salesStats] = await Promise.all([
        getProductCollaborators(db, p.id),
        getProductSeasonsAndEpisodes(db, p.id, { includeFullMedia: false }),
        query(
          `SELECT COUNT(*)::int AS total_views,
                  COUNT(*) FILTER (WHERE is_eligible_view)::int AS eligible_views,
                  COUNT(*) FILTER (WHERE is_preview)::int AS preview_views,
                  COALESCE(SUM(watch_seconds), 0)::int AS watch_seconds
           FROM monetization_view_events WHERE product_id = $1`,
          [p.id],
        ),
        query(
          `SELECT COUNT(*) FILTER (WHERE status = 'completed')::int AS sales_count,
                  COALESCE(SUM(gross_amount_ngn) FILTER (WHERE status = 'completed'), 0)::int AS gross_ngn,
                  COALESCE(SUM(platform_fee_ngn) FILTER (WHERE status = 'completed'), 0)::int AS commission_ngn,
                  COALESCE(SUM(creator_pool_ngn) FILTER (WHERE status = 'completed'), 0)::int AS net_pool_ngn
           FROM monetization_purchases WHERE product_id = $1`,
          [p.id],
        ),
      ])
      return {
        ...p,
        category_label: categoryMap[p.category_slug]?.label || p.category_slug,
        active_commission_bps: categoryMap[p.category_slug]?.commission_bps ?? MONETIZATION_DEFAULT_COMMISSION_BPS,
        collaborators,
        seasons,
        private_stats: {
          ...viewStats.rows[0],
          ...salesStats.rows[0],
        },
      }
    }),
  )

  const { rows: collabInvites } = await query(
    `SELECT c.*, p.title AS product_title, p.status AS product_status, p.category_slug,
            lead.username AS lead_username, lead.full_name AS lead_name
     FROM monetization_collaborators c
     JOIN monetization_products p ON p.id = c.product_id
     JOIN users lead ON lead.id = p.lead_creator_id
     WHERE c.user_id = $1
     ORDER BY (c.status = 'pending') DESC, c.created_at DESC`,
    [userId],
  )

  const { rows: ledger } = await query(
    `SELECT l.*, p.title AS product_title
     FROM monetization_ledger l
     JOIN monetization_products p ON p.id = l.product_id
     WHERE l.recipient_user_id = $1
     ORDER BY l.created_at DESC LIMIT 100`,
    [userId],
  )

  const { rows: withdrawals } = await query(
    `SELECT id, amount, status, reference, created_at
     FROM wallet_transactions
     WHERE user_id = $1 AND type = 'withdrawal'
     ORDER BY created_at DESC LIMIT 30`,
    [userId],
  )

  const { rows: copyrightNotices } = await query(
    `SELECT r.*, p.title AS product_title,
            (SELECT json_agg(a ORDER BY a.created_at DESC) FROM monetization_appeals a WHERE a.report_id = r.id) AS appeals
     FROM monetization_copyright_reports r
     JOIN monetization_products p ON p.id = r.product_id
     LEFT JOIN monetization_collaborators c ON c.product_id = p.id
     WHERE p.lead_creator_id = $1 OR c.user_id = $1
     ORDER BY r.created_at DESC LIMIT 50`,
    [userId],
  )

  const settledEarnings = ledger
    .filter((row) => ['creator_credit', 'payout_released', 'subscription_allocation'].includes(row.entry_type) && row.status === 'settled')
    .reduce((sum, row) => sum + Number(row.amount_ngn || 0), 0)
  const heldBalance = ledger
    .filter((row) => row.entry_type === 'held_payout' && row.status === 'held')
    .reduce((sum, row) => sum + Number(row.amount_ngn || 0), 0)
  const totalViews = products.reduce((sum, p) => sum + Number(p.private_stats?.total_views || 0), 0)
  const totalSales = products.reduce((sum, p) => sum + Number(p.private_stats?.sales_count || 0), 0)
  const grossRevenue = products.reduce((sum, p) => sum + Number(p.private_stats?.gross_ngn || 0), 0)
  const totalCommission = products.reduce((sum, p) => sum + Number(p.private_stats?.commission_ngn || 0), 0)

  const suspension = await isUserMonetizationSuspended(userId)

  return {
    summary: {
      total_products: products.length,
      total_sales: totalSales,
      total_views: totalViews,
      gross_revenue_ngn: grossRevenue,
      platform_commission_ngn: totalCommission,
      net_earnings_ngn: settledEarnings,
      held_balance_ngn: heldBalance,
      withdrawable_balance_ngn: walletBalance,
      suspension_status: suspension,
    },
    config,
    products,
    collaborations: collabInvites.map((c) => ({
      ...c,
      share_percent: Number((c.share_bps / 100).toFixed(2)),
    })),
    ledger,
    withdrawals,
    copyright_notices: copyrightNotices,
  }
}

export async function getViewerLibrary(userId) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to view your library.')
  const { rows: purchases } = await query(
    `SELECT pu.*, p.title AS product_title, p.poster_url, p.product_type, p.category_slug,
            s.title AS season_title, e.title AS episode_title,
            u.username AS creator_username, u.full_name AS creator_name
     FROM monetization_purchases pu
     JOIN monetization_products p ON p.id = pu.product_id
     JOIN users u ON u.id = p.lead_creator_id
     LEFT JOIN monetization_seasons s ON s.id = pu.season_id
     LEFT JOIN monetization_episodes e ON e.id = pu.episode_id
     WHERE pu.buyer_id = $1
     ORDER BY pu.created_at DESC`,
    [userId],
  )
  const { rows: subscriptions } = await query(
    `SELECT sub.*, p.title AS product_title, p.poster_url,
            u.username AS creator_username, u.full_name AS creator_name
     FROM monetization_subscriptions sub
     JOIN monetization_products p ON p.id = sub.product_id
     JOIN users u ON u.id = p.lead_creator_id
     WHERE sub.buyer_id = $1
     ORDER BY sub.expires_at DESC`,
    [userId],
  )
  const walletBalance = await getWalletBalance(userId)
  return {
    wallet_balance: walletBalance,
    purchases,
    subscriptions,
  }
}

export async function submitCopyrightReport(userId, body = {}) {
  await ensureMonetizationTables()
  if (!UUID_RE.test(String(userId || ''))) throw bad(401, 'Sign in to report copyright or piracy.')
  const productId = body.product_id
  if (!UUID_RE.test(String(productId || ''))) throw bad(400, 'Invalid product ID.')
  const reasonKey = String(body.reason_key || 'copyright').trim()
  const statement = String(body.statement || '').trim().slice(0, 2000)
  if (statement.length < 15) throw bad(400, 'Provide a brief description of the infringement or ownership claim (at least 15 characters).')
  const evidenceUrls = Array.isArray(body.evidence_urls)
    ? body.evidence_urls.map((u) => String(u || '').trim()).filter(isSafeHttpUrl).slice(0, 8)
    : []

  const { rows: prodRows } = await query(`SELECT id, title, lead_creator_id FROM monetization_products WHERE id = $1`, [productId])
  if (!prodRows[0]) throw bad(404, 'Product not found.')

  const { rows } = await query(
    `INSERT INTO monetization_copyright_reports (product_id, reporter_id, reason_key, statement, evidence_urls, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'open')
     RETURNING *`,
    [productId, userId, reasonKey, statement, JSON.stringify(evidenceUrls)],
  )
  // Place temporary payout hold on disputed funds until reviewed.
  await query(`UPDATE monetization_products SET payout_frozen = TRUE, updated_at = NOW() WHERE id = $1`, [productId])
  await logAudit({ query }, { actorId: userId, productId, entityType: 'copyright_report', entityId: rows[0].id, event: 'report_submitted', detail: { reasonKey } })

  await safeNotify(prodRows[0].lead_creator_id, {
    type: 'monetization_copyright_notice',
    title: 'Copyright report received',
    body: `A copyright or ownership report was submitted on "${prodRows[0].title}". Payouts are temporarily held while our team reviews it.`,
    link_url: '/monetization?tab=copyright',
    metadata: { product_id: productId, report_id: rows[0].id },
  })
  return { report: rows[0] }
}

export async function submitCopyrightAppeal(userId, body = {}) {
  await ensureMonetizationTables()
  const reportId = body.report_id
  const statement = String(body.counter_statement || '').trim().slice(0, 2000)
  if (!UUID_RE.test(String(reportId || ''))) throw bad(400, 'Invalid report ID.')
  if (statement.length < 15) throw bad(400, 'Provide your counter-notification statement (at least 15 characters).')
  const evidenceUrls = Array.isArray(body.evidence_urls)
    ? body.evidence_urls.map((u) => String(u || '').trim()).filter(isSafeHttpUrl).slice(0, 8)
    : []

  const { rows: repRows } = await query(
    `SELECT r.*, p.lead_creator_id FROM monetization_copyright_reports r
     JOIN monetization_products p ON p.id = r.product_id WHERE r.id = $1`,
    [reportId],
  )
  const report = repRows[0]
  if (!report) throw bad(404, 'Report not found.')
  if (report.lead_creator_id !== userId) throw bad(403, 'Only the lead publisher can submit a counter-notification.')

  const { rows } = await query(
    `INSERT INTO monetization_appeals (report_id, product_id, appellant_id, counter_statement, evidence_urls, status)
     VALUES ($1, $2, $3, $4, $5::jsonb, 'open')
     RETURNING *`,
    [reportId, report.product_id, userId, statement, JSON.stringify(evidenceUrls)],
  )
  await logAudit({ query }, { actorId: userId, productId: report.product_id, entityType: 'copyright_appeal', entityId: rows[0].id, event: 'appeal_submitted', detail: { reportId } })
  return { appeal: rows[0] }
}

export async function getAdminMonetizationDashboard() {
  await ensureMonetizationTables()
  const [config, totals, reports, appeals, strikes, products, purchases, processing, audit] = await Promise.all([
    listMonetizationConfig(),
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM monetization_products) AS total_products,
         (SELECT COUNT(*)::int FROM monetization_products WHERE status = 'published') AS published_products,
         COUNT(*)::int AS total_transactions,
         COALESCE(SUM(gross_amount_ngn) FILTER (WHERE status = 'completed'), 0)::int AS gross_revenue_ngn,
         COALESCE(SUM(platform_fee_ngn) FILTER (WHERE status = 'completed'), 0)::int AS platform_commissions_ngn,
         COALESCE(SUM(creator_pool_ngn) FILTER (WHERE status = 'completed'), 0)::int AS creator_earnings_ngn,
         COALESCE(SUM(gross_amount_ngn) FILTER (WHERE status = 'completed' AND revenue_class = 'series_subscription'), 0)::int AS subscription_revenue_ngn,
         COALESCE(SUM(gross_amount_ngn) FILTER (WHERE status IN ('refunded', 'chargeback')), 0)::int AS refunds_ngn,
         (SELECT COUNT(*)::int FROM monetization_view_events) AS total_views_internal,
         (SELECT COUNT(*)::int FROM monetization_view_events WHERE is_eligible_view) AS eligible_views_internal
       FROM monetization_purchases`,
    ),
    query(
      `SELECT r.*, p.title AS product_title, p.status AS product_status,
              rep.username AS reporter_username, own.username AS owner_username
       FROM monetization_copyright_reports r
       JOIN monetization_products p ON p.id = r.product_id
       JOIN users rep ON rep.id = r.reporter_id
       JOIN users own ON own.id = p.lead_creator_id
       ORDER BY (r.status = 'open') DESC, r.created_at DESC LIMIT 60`,
    ),
    query(
      `SELECT a.*, p.title AS product_title, u.username AS appellant_username
       FROM monetization_appeals a
       JOIN monetization_products p ON p.id = a.product_id
       JOIN users u ON u.id = a.appellant_id
       ORDER BY (a.status = 'open') DESC, a.created_at DESC LIMIT 40`,
    ),
    query(
      `SELECT s.*, u.username AS creator_username, p.title AS product_title
       FROM monetization_strikes s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN monetization_products p ON p.id = s.product_id
       ORDER BY s.created_at DESC LIMIT 50`,
    ),
    query(
      `SELECT p.id, p.title, p.category_slug, p.product_type, p.status, p.payout_frozen, p.created_at,
              u.username AS creator_username, u.full_name AS creator_name,
              (SELECT COUNT(*)::int FROM monetization_purchases mp WHERE mp.product_id = p.id AND mp.status = 'completed') AS sales_count,
              (SELECT COALESCE(SUM(mp.gross_amount_ngn), 0)::int FROM monetization_purchases mp WHERE mp.product_id = p.id AND mp.status = 'completed') AS gross_ngn,
              (SELECT COUNT(*)::int FROM monetization_view_events mv WHERE mv.product_id = p.id) AS total_views
       FROM monetization_products p
       JOIN users u ON u.id = p.lead_creator_id
       ORDER BY p.created_at DESC LIMIT 50`,
    ),
    query(
      `SELECT pu.*, p.title AS product_title, u.username AS buyer_username
       FROM monetization_purchases pu
       JOIN monetization_products p ON p.id = pu.product_id
       JOIN users u ON u.id = pu.buyer_id
       ORDER BY pu.created_at DESC LIMIT 60`,
    ),
    query(`SELECT COALESCE(SUM(processing_fee_ngn), 0)::int AS processing_fees_ngn FROM monetization_purchases`),
    query(
      `SELECT a.*, u.username AS actor_username
       FROM monetization_audit_log a
       LEFT JOIN users u ON u.id = a.actor_id
       ORDER BY a.created_at DESC LIMIT 60`,
    ),
  ])

  return {
    summary: {
      ...totals.rows[0],
      processing_fees_ngn: processing.rows[0]?.processing_fees_ngn || 0,
    },
    config,
    reports: reports.rows,
    appeals: appeals.rows,
    strikes: strikes.rows,
    products: products.rows,
    purchases: purchases.rows,
    audit_log: audit.rows,
  }
}

export async function adminUpdateCategoryConfig(adminId, body = {}) {
  await ensureMonetizationTables()
  const slug = String(body.category_slug || '').trim()
  const commissionBps = Number(body.commission_bps)
  const minPrice = Number(body.min_price_ngn ?? MONETIZATION_MIN_PRICE_NGN)
  const maxPrice = Number(body.max_price_ngn ?? MONETIZATION_MAX_PRICE_NGN)
  const enabled = body.enabled !== false
  if (!Number.isSafeInteger(commissionBps) || commissionBps < 0 || commissionBps > 5000) {
    throw bad(400, 'Commission rate must be between 0% and 50% (0–5000 bps).')
  }
  if (!Number.isSafeInteger(minPrice) || !Number.isSafeInteger(maxPrice) || minPrice < 0 || maxPrice < minPrice) {
    throw bad(400, 'Enter valid minimum and maximum pricing guardrails.')
  }
  const { rows } = await query(
    `UPDATE monetization_config
     SET commission_bps = $1, min_price_ngn = $2, max_price_ngn = $3, enabled = $4, updated_by = $5, updated_at = NOW()
     WHERE category_slug = $6
     RETURNING *`,
    [commissionBps, minPrice, maxPrice, enabled, adminId, slug],
  )
  if (!rows[0]) throw bad(404, 'Category not found.')
  await logAudit({ query }, {
    actorId: adminId,
    entityType: 'config',
    entityId: slug,
    event: 'commission_config_updated',
    detail: { commissionBps, minPrice, maxPrice, enabled },
  })
  return { category: rows[0] }
}

export async function adminReviewCopyrightReport(adminId, body = {}) {
  await ensureMonetizationTables()
  const reportId = body.report_id
  const decision = String(body.decision || '').trim()
  const strikeAction = String(body.strike_action || '').trim()
  const note = String(body.resolution_note || '').trim().slice(0, 1000)
  if (!UUID_RE.test(String(reportId || ''))) throw bad(400, 'Invalid report ID.')
  if (!['dismissed', 'restricted', 'removed'].includes(decision)) throw bad(400, 'Invalid review decision.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: repRows } = await client.query(
      `SELECT r.*, p.title, p.lead_creator_id FROM monetization_copyright_reports r
       JOIN monetization_products p ON p.id = r.product_id WHERE r.id = $1 FOR UPDATE`,
      [reportId],
    )
    const report = repRows[0]
    if (!report) throw bad(404, 'Report not found.')

    await client.query(
      `UPDATE monetization_copyright_reports
       SET status = $1, resolution_note = $2, strike_applied = $3, reviewed_by = $4, reviewed_at = NOW()
       WHERE id = $5`,
      [decision, note, strikeAction, adminId, reportId],
    )

    if (decision === 'dismissed') {
      await client.query(`UPDATE monetization_products SET payout_frozen = FALSE, updated_at = NOW() WHERE id = $1`, [report.product_id])
      // Release any held payouts linked to this product
      const { rows: held } = await client.query(
        `SELECT * FROM monetization_ledger WHERE product_id = $1 AND entry_type = 'held_payout' AND status = 'held' FOR UPDATE`,
        [report.product_id],
      )
      for (const h of held) {
        if (h.recipient_user_id && h.amount_ngn > 0) {
          await creditWallet(client, {
            userId: h.recipient_user_id,
            amount: h.amount_ngn,
            type: 'product_payout_release',
            reference: `rel_${h.id.slice(0, 12)}`,
          })
          await client.query(
            `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
             VALUES ($1, $2, $3, 'payout_released', $4, $5, 'settled', 'Released after copyright review dismissed')`,
            [h.purchase_id, h.product_id, h.recipient_user_id, h.amount_ngn, h.share_bps],
          )
        }
        await client.query(`UPDATE monetization_ledger SET status = 'released' WHERE id = $1`, [h.id])
      }
    } else {
      await client.query(
        `UPDATE monetization_products SET status = $1, payout_frozen = TRUE, restriction_reason = $2, updated_at = NOW() WHERE id = $3`,
        [decision, note || 'Restricted following copyright review', report.product_id],
      )
      if (['warning', 'strike', 'monetization_freeze', 'suspension'].includes(strikeAction)) {
        await client.query(
          `INSERT INTO monetization_strikes (user_id, product_id, report_id, action, reason, issued_by)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [report.lead_creator_id, report.product_id, reportId, strikeAction, note || report.reason_key, adminId],
        )
      }
    }

    await logAudit(client, {
      actorId: adminId,
      productId: report.product_id,
      entityType: 'copyright_report',
      entityId: reportId,
      event: `report_${decision}`,
      detail: { note, strikeAction },
    })
    await client.query('COMMIT')

    await safeNotify(report.lead_creator_id, {
      type: 'monetization_copyright_decision',
      title: `Copyright review: ${decision}`,
      body: `Review completed for "${report.title}".${note ? ' ' + note : ''}`,
      link_url: '/monetization?tab=copyright',
      metadata: { product_id: report.product_id, report_id: reportId, decision },
    })
    return { report_id: reportId, status: decision }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function adminReviewCopyrightAppeal(adminId, body = {}) {
  await ensureMonetizationTables()
  const appealId = body.appeal_id
  const decision = body.decision === 'reinstated' ? 'reinstated' : 'upheld'
  const note = String(body.admin_note || '').trim().slice(0, 1000)
  if (!UUID_RE.test(String(appealId || ''))) throw bad(400, 'Invalid appeal ID.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: aRows } = await client.query(
      `SELECT a.*, p.title FROM monetization_appeals a
       JOIN monetization_products p ON p.id = a.product_id WHERE a.id = $1 FOR UPDATE`,
      [appealId],
    )
    const appeal = aRows[0]
    if (!appeal) throw bad(404, 'Appeal not found.')

    await client.query(
      `UPDATE monetization_appeals SET status = $1, admin_note = $2, reviewed_by = $3, reviewed_at = NOW() WHERE id = $4`,
      [decision, note, adminId, appealId],
    )
    if (decision === 'reinstated') {
      await client.query(
        `UPDATE monetization_products SET status = 'published', payout_frozen = FALSE, restriction_reason = '', updated_at = NOW() WHERE id = $1`,
        [appeal.product_id],
      )
    }
    await logAudit(client, {
      actorId: adminId,
      productId: appeal.product_id,
      entityType: 'copyright_appeal',
      entityId: appealId,
      event: `appeal_${decision}`,
      detail: { note },
    })
    await client.query('COMMIT')
    await safeNotify(appeal.appellant_id, {
      type: 'monetization_appeal_decision',
      title: `Appeal ${decision}`,
      body: `Your appeal for "${appeal.title}" was ${decision}.${note ? ' ' + note : ''}`,
      link_url: '/monetization?tab=copyright',
      metadata: { product_id: appeal.product_id, appeal_id: appealId },
    })
    return { appeal_id: appealId, status: decision }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export async function adminRefundPurchase(adminId, body = {}) {
  await ensureMonetizationTables()
  const purchaseId = body.purchase_id
  const reason = String(body.reason || 'Refund approved by administrator').trim().slice(0, 500)
  const kind = body.kind === 'chargeback' ? 'chargeback' : 'refunded'
  if (!UUID_RE.test(String(purchaseId || ''))) throw bad(400, 'Invalid purchase ID.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: pRows } = await client.query(`SELECT * FROM monetization_purchases WHERE id = $1 FOR UPDATE`, [purchaseId])
    const purchase = pRows[0]
    if (!purchase) throw bad(404, 'Purchase not found.')
    if (purchase.status !== 'completed') throw bad(409, 'This purchase has already been refunded or reversed.')

    await client.query(
      `UPDATE monetization_purchases SET status = $1, refund_reason = $2, refunded_at = NOW() WHERE id = $3`,
      [kind, reason, purchaseId],
    )
    await client.query(`UPDATE monetization_entitlements SET active = FALSE WHERE purchase_id = $1`, [purchaseId])
    await client.query(`UPDATE monetization_subscriptions SET status = 'revoked' WHERE purchase_id = $1`, [purchaseId])

    await creditWallet(client, {
      userId: purchase.buyer_id,
      amount: purchase.gross_amount_ngn,
      type: 'product_refund',
      reference: `ref_${purchase.tx_ref}`,
    })
    await client.query(
      `INSERT INTO monetization_ledger (purchase_id, product_id, recipient_user_id, entry_type, amount_ngn, share_bps, status, note)
       VALUES ($1, $2, $3, 'refund_reversal', $4, 0, 'reversed', $5)`,
      [purchaseId, purchase.product_id, purchase.buyer_id, -purchase.gross_amount_ngn, reason],
    )
    await client.query(
      `UPDATE monetization_ledger SET status = 'reversed' WHERE purchase_id = $1 AND entry_type IN ('held_payout', 'subscription_pool')`,
      [purchaseId],
    )
    await logAudit(client, {
      actorId: adminId,
      productId: purchase.product_id,
      entityType: 'purchase',
      entityId: purchaseId,
      event: `purchase_${kind}`,
      detail: { reason, gross_amount_ngn: purchase.gross_amount_ngn },
    })
    await client.query('COMMIT')

    await safeNotify(purchase.buyer_id, {
      type: 'monetization_refund',
      title: 'Purchase refunded',
      body: `${fmtNgn(purchase.gross_amount_ngn)} has been returned to your ChombuTar Wallet. Access has been revoked.`,
      link_url: '/wallet',
      metadata: { purchase_id: purchaseId },
    })
    return { purchase_id: purchaseId, status: kind }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
