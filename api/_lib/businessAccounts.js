import crypto from 'node:crypto'
import { query } from './db.js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const BUSINESS_ROLES = ['owner', 'admin', 'manager', 'member']
export const BUSINESS_ROLE_RANK = {
  member: 1,
  manager: 2,
  admin: 3,
  owner: 4,
}

export const CAMPAIGN_OBJECTIVES = [
  'awareness',
  'booking_drive',
  'sponsorship',
  'event_promotion',
  'talent_call',
  'partnership',
]

export const CAMPAIGN_SURFACES = ['home', 'showroom', 'bentofield', 'vibes', 'matches']

const bad = (status, message) => Object.assign(new Error(message), { status })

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

function cleanUrl(raw, label = 'URL') {
  if (raw == null || String(raw).trim() === '') return null
  const val = String(raw).trim()
  if (!isSafeUrl(val)) throw bad(400, `Provide a valid ${label}.`)
  return val
}

function cleanText(raw, maxLen, fieldLabel, required = false) {
  const val = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (required && val.length < 2) {
    throw bad(400, `${fieldLabel} must be at least 2 characters.`)
  }
  if (val.length > maxLen) {
    throw bad(400, `${fieldLabel} must be ${maxLen} characters or fewer.`)
  }
  return val
}

function makeSlug(name) {
  const base = String(name || 'business')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'business'
  const suffix = crypto.randomBytes(3).toString('hex')
  return `${base}-${suffix}`
}

let businessSchemaPromise = null
export async function ensureBusinessSchema() {
  if (businessSchemaPromise) return businessSchemaPromise
  businessSchemaPromise = (async () => {
    try {
      // Idempotently tag individual vs business-only accounts without altering
      // users.role CHECK constraint ('talent' | 'client' | 'dual').
      await query(`
        ALTER TABLE users
        ADD COLUMN IF NOT EXISTS account_kind TEXT NOT NULL DEFAULT 'individual'
      `).catch(() => {})

      await query(`
        CREATE TABLE IF NOT EXISTS business_accounts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          business_name TEXT NOT NULL,
          slug TEXT UNIQUE NOT NULL,
          category TEXT NOT NULL DEFAULT 'General Business',
          description TEXT NOT NULL DEFAULT '',
          logo_url TEXT,
          cover_url TEXT,
          website TEXT,
          contact_email TEXT,
          country TEXT NOT NULL DEFAULT 'Nigeria',
          location TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'active'
            CHECK (status IN ('active', 'pending', 'suspended')),
          verification_status TEXT NOT NULL DEFAULT 'unverified'
            CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'rejected')),
          linked_advertiser_id UUID,
          settings JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_accounts_owner ON business_accounts (owner_user_id, created_at DESC)`)

      await query(`
        CREATE TABLE IF NOT EXISTS business_members (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          business_account_id UUID NOT NULL REFERENCES business_accounts(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role TEXT NOT NULL DEFAULT 'member'
            CHECK (role IN ('owner', 'admin', 'manager', 'member')),
          permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
          invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'active'
            CHECK (status IN ('active', 'revoked')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (business_account_id, user_id)
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_members_user ON business_members (user_id, status)`)

      await query(`
        CREATE TABLE IF NOT EXISTS business_audit_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          business_account_id UUID NOT NULL REFERENCES business_accounts(id) ON DELETE CASCADE,
          actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          details JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_audit_biz ON business_audit_logs (business_account_id, created_at DESC)`)

      await query(`
        CREATE TABLE IF NOT EXISTS business_campaigns (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          business_account_id UUID NOT NULL REFERENCES business_accounts(id) ON DELETE CASCADE,
          linked_ad_campaign_id UUID,
          created_by UUID REFERENCES users(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL DEFAULT '',
          objective TEXT NOT NULL DEFAULT 'awareness',
          surfaces JSONB NOT NULL DEFAULT '["home"]'::jsonb,
          targeting JSONB NOT NULL DEFAULT '{}'::jsonb,
          media_url TEXT,
          cta_label TEXT NOT NULL DEFAULT 'Learn more',
          cta_url TEXT,
          budget_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          spent_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'NGN',
          payment_status TEXT NOT NULL DEFAULT 'unpaid'
            CHECK (payment_status IN ('unpaid', 'pending', 'paid', 'refunded')),
          status TEXT NOT NULL DEFAULT 'draft'
            CHECK (status IN ('draft', 'under_review', 'approved', 'active', 'paused', 'completed', 'rejected')),
          start_at TIMESTAMPTZ,
          end_at TIMESTAMPTZ,
          impressions BIGINT NOT NULL DEFAULT 0,
          clicks BIGINT NOT NULL DEFAULT 0,
          conversions BIGINT NOT NULL DEFAULT 0,
          review_note TEXT,
          reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
          reviewed_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_campaigns_biz ON business_campaigns (business_account_id, created_at DESC)`)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_campaigns_live ON business_campaigns (status, payment_status, end_at)`)

      await query(`
        CREATE TABLE IF NOT EXISTS business_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          business_account_id UUID NOT NULL REFERENCES business_accounts(id) ON DELETE CASCADE,
          sender_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          kind TEXT NOT NULL DEFAULT 'notification'
            CHECK (kind IN ('notification', 'communication', 'support')),
          subject TEXT NOT NULL,
          body TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open'
            CHECK (status IN ('open', 'answered', 'closed', 'read')),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_messages_biz ON business_messages (business_account_id, created_at DESC)`)

      await query(`
        CREATE TABLE IF NOT EXISTS business_transactions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          business_account_id UUID NOT NULL REFERENCES business_accounts(id) ON DELETE CASCADE,
          campaign_id UUID REFERENCES business_campaigns(id) ON DELETE SET NULL,
          actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
          amount NUMERIC(14,2) NOT NULL DEFAULT 0,
          currency TEXT NOT NULL DEFAULT 'NGN',
          tx_type TEXT NOT NULL DEFAULT 'campaign_funding'
            CHECK (tx_type IN ('campaign_funding', 'sponsorship', 'refund', 'adjustment')),
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'completed', 'failed', 'refunded')),
          reference TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      await query(`CREATE INDEX IF NOT EXISTS idx_business_tx_biz ON business_transactions (business_account_id, created_at DESC)`)

      return true
    } catch (err) {
      businessSchemaPromise = null
      console.error('ensureBusinessSchema error:', err?.message || err)
      return false
    }
  })()
  return businessSchemaPromise
}

export async function logBusinessAudit(businessAccountId, actorUserId, action, entityType, entityId = null, details = {}) {
  try {
    await query(
      `INSERT INTO business_audit_logs (business_account_id, actor_user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [businessAccountId, actorUserId || null, action, entityType, entityId ? String(entityId) : null, JSON.stringify(details || {})],
    )
  } catch (err) {
    console.error('business audit log failed:', err?.message || err)
  }
}

export function defaultPermissionsForRole(role) {
  if (role === 'owner') {
    return {
      manage_profile: true,
      manage_campaigns: true,
      manage_billing: true,
      manage_team: true,
      view_analytics: true,
      manage_support: true,
    }
  }
  if (role === 'admin') {
    return {
      manage_profile: true,
      manage_campaigns: true,
      manage_billing: true,
      manage_team: true,
      view_analytics: true,
      manage_support: true,
    }
  }
  if (role === 'manager') {
    return {
      manage_profile: true,
      manage_campaigns: true,
      manage_billing: false,
      manage_team: false,
      view_analytics: true,
      manage_support: true,
    }
  }
  return {
    manage_profile: false,
    manage_campaigns: false,
    manage_billing: false,
    manage_team: false,
    view_analytics: true,
    manage_support: true,
  }
}

export async function isPlatformAdmin(userId) {
  if (!userId || !UUID_RE.test(String(userId))) return false
  const { rows } = await query('SELECT is_admin FROM users WHERE id = $1 LIMIT 1', [userId])
  return Boolean(rows[0]?.is_admin)
}

/**
 * Enforces strict business-scoped RBAC on every mutation & private read.
 * Returns { business, membership, isAdmin } or throws 403/404.
 * Note: Business membership NEVER grants personal subscriber privileges.
 */
export async function requireBusinessAccess(businessId, userId, allowedRoles = BUSINESS_ROLES) {
  if (!userId || !UUID_RE.test(String(userId))) throw bad(401, 'Sign in to access this business account.')
  if (!businessId || !UUID_RE.test(String(businessId))) throw bad(400, 'Invalid business account ID.')
  await ensureBusinessSchema()

  const { rows: bizRows } = await query(
    `SELECT id, owner_user_id, business_name, slug, category, description,
            logo_url, cover_url, website, contact_email, country, location,
            status, verification_status, linked_advertiser_id, settings, created_at, updated_at
     FROM business_accounts WHERE id = $1 LIMIT 1`,
    [businessId],
  )
  const business = bizRows[0]
  if (!business) throw bad(404, 'Business account not found.')

  const { rows: memberRows } = await query(
    `SELECT id, business_account_id, user_id, role, permissions, status, created_at
     FROM business_members
     WHERE business_account_id = $1 AND user_id = $2 AND status = 'active'
     LIMIT 1`,
    [businessId, userId],
  )
  const membership = memberRows[0] || null
  const admin = await isPlatformAdmin(userId)

  if (!membership && !admin) {
    throw bad(403, 'You do not have permission to access this business account.')
  }
  if (membership && allowedRoles && !allowedRoles.includes(membership.role) && !admin) {
    throw bad(403, 'Your role in this business account does not permit this action.')
  }

  return {
    business,
    membership: membership || { role: 'owner', permissions: defaultPermissionsForRole('owner'), status: 'active' },
    isAdmin: admin,
  }
}

export async function listUserBusinesses(userId) {
  if (!userId || !UUID_RE.test(String(userId))) throw bad(401, 'Sign in to view business accounts.')
  await ensureBusinessSchema()

  const { rows } = await query(
    `SELECT b.id, b.owner_user_id, b.business_name, b.slug, b.category, b.description,
            b.logo_url, b.cover_url, b.website, b.contact_email, b.country, b.location,
            b.status, b.verification_status, b.linked_advertiser_id, b.created_at, b.updated_at,
            m.role AS member_role, m.permissions AS member_permissions,
            (SELECT COUNT(*)::int FROM business_members bm WHERE bm.business_account_id = b.id AND bm.status = 'active') AS team_count,
            (SELECT COUNT(*)::int FROM business_campaigns bc WHERE bc.business_account_id = b.id) AS campaign_count,
            (SELECT COUNT(*)::int FROM business_campaigns bc WHERE bc.business_account_id = b.id AND bc.status IN ('active', 'approved')) AS live_campaign_count
     FROM business_accounts b
     JOIN business_members m ON m.business_account_id = b.id
     WHERE m.user_id = $1 AND m.status = 'active'
     ORDER BY b.created_at DESC`,
    [userId],
  )
  return rows
}

async function tryLinkLegacyAdvertiser(userId, businessName) {
  try {
    const { rows: exists } = await query("SELECT to_regclass('ad_advertisers') IS NOT NULL AS ok")
    if (!exists[0]?.ok) return null
    const { rows } = await query(
      `WITH added AS (
         INSERT INTO ad_advertisers (owner_id, legal_name)
         SELECT $1, $2
         WHERE (SELECT COUNT(*) FROM ad_advertisers WHERE owner_id = $1) < 3
         ON CONFLICT DO NOTHING
         RETURNING id
       )
       SELECT id FROM added
       UNION ALL
       SELECT id FROM ad_advertisers WHERE owner_id = $1 AND lower(btrim(legal_name)) = lower($2)
       LIMIT 1`,
      [userId, businessName],
    )
    return rows[0]?.id || null
  } catch {
    return null
  }
}

export async function createBusinessAccount(userId, payload = {}) {
  if (!userId || !UUID_RE.test(String(userId))) throw bad(401, 'Sign in to create a business account.')
  await ensureBusinessSchema()

  const businessName = cleanText(payload.business_name || payload.businessName, 100, 'Business name', true)
  const category = cleanText(payload.category || 'General Business', 60, 'Business category') || 'General Business'
  const description = cleanText(payload.description || '', 800, 'Description')
  const website = cleanUrl(payload.website, 'website URL')
  const logoUrl = cleanUrl(payload.logo_url || payload.logoUrl, 'logo URL')
  const coverUrl = cleanUrl(payload.cover_url || payload.coverUrl, 'cover image URL')
  const rawEmail = String(payload.contact_email || payload.contactEmail || '').trim().toLowerCase()
  if (rawEmail && !EMAIL_RE.test(rawEmail)) throw bad(400, 'Enter a valid business contact email.')
  const country = cleanText(payload.country || 'Nigeria', 80, 'Country') || 'Nigeria'
  const location = cleanText(payload.location || '', 120, 'Location')

  const slug = makeSlug(businessName)
  const linkedAdvertiserId = await tryLinkLegacyAdvertiser(userId, businessName)

  const { rows } = await query(
    `INSERT INTO business_accounts
       (owner_user_id, business_name, slug, category, description, logo_url, cover_url,
        website, contact_email, country, location, status, verification_status, linked_advertiser_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active','unverified',$12)
     RETURNING *`,
    [
      userId,
      businessName,
      slug,
      category,
      description,
      logoUrl,
      coverUrl,
      website,
      rawEmail || null,
      country,
      location,
      linkedAdvertiserId,
    ],
  )
  const business = rows[0]

  await query(
    `INSERT INTO business_members (business_account_id, user_id, role, permissions, invited_by, status)
     VALUES ($1, $2, 'owner', $3::jsonb, $2, 'active')
     ON CONFLICT (business_account_id, user_id) DO UPDATE SET role = 'owner', status = 'active'`,
    [business.id, userId, JSON.stringify(defaultPermissionsForRole('owner'))],
  )

  await query(
    `INSERT INTO business_messages (business_account_id, sender_user_id, kind, subject, body, status)
     VALUES ($1, $2, 'notification', $3, $4, 'open')`,
    [
      business.id,
      userId,
      'Business workspace ready',
      `${businessName} has been created as a separate Business / Advertiser workspace. Its campaigns, team permissions, billing, and records remain isolated from your personal subscriber profile.`,
    ],
  )

  await logBusinessAudit(business.id, userId, 'business_created', 'business_account', business.id, {
    business_name: businessName,
    category,
    linked_advertiser_id: linkedAdvertiserId,
  })

  return {
    ...business,
    member_role: 'owner',
    member_permissions: defaultPermissionsForRole('owner'),
  }
}

export async function updateBusinessProfile(businessId, userId, payload = {}) {
  const { business } = await requireBusinessAccess(businessId, userId, ['owner', 'admin', 'manager'])
  const businessName = payload.business_name !== undefined
    ? cleanText(payload.business_name, 100, 'Business name', true)
    : business.business_name
  const category = payload.category !== undefined
    ? cleanText(payload.category, 60, 'Business category', true)
    : business.category
  const description = payload.description !== undefined
    ? cleanText(payload.description, 800, 'Description')
    : business.description
  const website = payload.website !== undefined ? cleanUrl(payload.website, 'website URL') : business.website
  const logoUrl = payload.logo_url !== undefined ? cleanUrl(payload.logo_url, 'logo URL') : business.logo_url
  const coverUrl = payload.cover_url !== undefined ? cleanUrl(payload.cover_url, 'cover URL') : business.cover_url
  let contactEmail = business.contact_email
  if (payload.contact_email !== undefined) {
    const raw = String(payload.contact_email || '').trim().toLowerCase()
    if (raw && !EMAIL_RE.test(raw)) throw bad(400, 'Enter a valid business contact email.')
    contactEmail = raw || null
  }
  const country = payload.country !== undefined ? cleanText(payload.country, 80, 'Country') || 'Nigeria' : business.country
  const location = payload.location !== undefined ? cleanText(payload.location, 120, 'Location') : business.location

  const { rows } = await query(
    `UPDATE business_accounts
     SET business_name = $2,
         category = $3,
         description = $4,
         website = $5,
         logo_url = $6,
         cover_url = $7,
         contact_email = $8,
         country = $9,
         location = $10,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [businessId, businessName, category, description, website, logoUrl, coverUrl, contactEmail, country, location],
  )

  await logBusinessAudit(businessId, userId, 'profile_updated', 'business_account', businessId, {
    business_name: businessName,
    category,
    location,
  })
  return rows[0]
}

export async function switchBusinessContext(businessId, userId) {
  const { business, membership, isAdmin } = await requireBusinessAccess(businessId, userId, BUSINESS_ROLES)
  await logBusinessAudit(businessId, userId, 'context_switched', 'business_account', businessId, {
    role: membership.role,
  })
  return {
    context: 'business',
    isolated_from_personal: true,
    business: {
      id: business.id,
      business_name: business.business_name,
      slug: business.slug,
      category: business.category,
      logo_url: business.logo_url,
      status: business.status,
      verification_status: business.verification_status,
    },
    role: membership.role,
    permissions: membership.permissions || defaultPermissionsForRole(membership.role),
    is_admin: isAdmin,
  }
}

export async function getBusinessDashboard(businessId, userId) {
  const { business, membership, isAdmin } = await requireBusinessAccess(businessId, userId, BUSINESS_ROLES)

  const [campaignsRes, membersRes, auditRes, messagesRes, txRes] = await Promise.all([
    query(
      `SELECT * FROM business_campaigns WHERE business_account_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [businessId],
    ),
    query(
      `SELECT m.id, m.user_id, m.role, m.permissions, m.status, m.created_at,
              u.full_name, u.username, u.avatar_url
       FROM business_members m
       JOIN users u ON u.id = m.user_id
       WHERE m.business_account_id = $1 AND m.status = 'active'
       ORDER BY CASE m.role WHEN 'owner' THEN 1 WHEN 'admin' THEN 2 WHEN 'manager' THEN 3 ELSE 4 END, m.created_at ASC`,
      [businessId],
    ),
    query(
      `SELECT l.id, l.action, l.entity_type, l.entity_id, l.details, l.created_at,
              u.username AS actor_username, u.full_name AS actor_name
       FROM business_audit_logs l
       LEFT JOIN users u ON u.id = l.actor_user_id
       WHERE l.business_account_id = $1
       ORDER BY l.created_at DESC
       LIMIT 60`,
      [businessId],
    ),
    query(
      `SELECT m.id, m.kind, m.subject, m.body, m.status, m.created_at,
              u.username AS sender_username
       FROM business_messages m
       LEFT JOIN users u ON u.id = m.sender_user_id
       WHERE m.business_account_id = $1
       ORDER BY m.created_at DESC
       LIMIT 60`,
      [businessId],
    ),
    query(
      `SELECT t.id, t.campaign_id, t.amount, t.currency, t.tx_type, t.status, t.reference, t.description, t.created_at
       FROM business_transactions t
       WHERE t.business_account_id = $1
       ORDER BY t.created_at DESC
       LIMIT 60`,
      [businessId],
    ),
  ])

  const campaigns = campaignsRes.rows || []
  const totals = campaigns.reduce(
    (acc, c) => {
      acc.total_campaigns += 1
      if (c.status === 'active' || c.status === 'approved') acc.active_campaigns += 1
      if (c.status === 'under_review') acc.pending_review += 1
      acc.impressions += Number(c.impressions || 0)
      acc.clicks += Number(c.clicks || 0)
      acc.conversions += Number(c.conversions || 0)
      acc.budget_committed += Number(c.budget_amount || 0)
      acc.total_spent += Number(c.spent_amount || 0)
      return acc
    },
    {
      total_campaigns: 0,
      active_campaigns: 0,
      pending_review: 0,
      impressions: 0,
      clicks: 0,
      conversions: 0,
      budget_committed: 0,
      total_spent: 0,
    },
  )
  totals.ctr_percent = totals.impressions > 0 ? Number(((totals.clicks / totals.impressions) * 100).toFixed(2)) : 0

  // Also include legacy ad_campaigns when linked so no duplicate ad inventory exists.
  let legacyCampaigns = []
  if (business.linked_advertiser_id) {
    try {
      const { rows: exists } = await query("SELECT to_regclass('ad_campaigns') IS NOT NULL AS ok")
      if (exists[0]?.ok) {
        const res = await query(
          `SELECT id, title, state, target_location, target_work_type, start_at, end_at, created_at
           FROM ad_campaigns WHERE advertiser_id = $1 ORDER BY created_at DESC LIMIT 30`,
          [business.linked_advertiser_id],
        )
        legacyCampaigns = res.rows || []
      }
    } catch {
      legacyCampaigns = []
    }
  }

  return {
    context: 'business',
    isolated_from_personal: true,
    business,
    membership: {
      role: membership.role,
      permissions: membership.permissions || defaultPermissionsForRole(membership.role),
      is_admin: isAdmin,
    },
    analytics: totals,
    campaigns,
    legacy_ad_campaigns: legacyCampaigns,
    team: membersRes.rows || [],
    transactions: txRes.rows || [],
    messages: messagesRes.rows || [],
    audit_logs: auditRes.rows || [],
  }
}

export async function createBusinessCampaign(businessId, userId, payload = {}) {
  const { business } = await requireBusinessAccess(businessId, userId, ['owner', 'admin', 'manager'])
  if (business.status === 'suspended') throw bad(403, 'Suspended business accounts cannot create campaigns.')

  const title = cleanText(payload.title, 120, 'Campaign title', true)
  const summary = cleanText(payload.summary || '', 600, 'Campaign summary')
  const objective = CAMPAIGN_OBJECTIVES.includes(payload.objective) ? payload.objective : 'awareness'
  const rawSurfaces = Array.isArray(payload.surfaces) ? payload.surfaces : ['home']
  const surfaces = rawSurfaces.filter((s) => CAMPAIGN_SURFACES.includes(s))
  if (!surfaces.length) surfaces.push('home')

  const targeting = {
    location: cleanText(payload.target_location || payload.targeting?.location || '', 120, 'Target location'),
    niche: cleanText(payload.target_niche || payload.targeting?.niche || '', 120, 'Target niche'),
    identity: ['all', 'talent', 'client', 'guest'].includes(payload.targeting?.identity)
      ? payload.targeting.identity
      : 'all',
  }
  const mediaUrl = cleanUrl(payload.media_url, 'campaign media URL')
  const ctaLabel = cleanText(payload.cta_label || 'Learn more', 36, 'Call-to-action label') || 'Learn more'
  const ctaUrl = cleanUrl(payload.cta_url, 'destination URL')
  const budgetAmount = Math.max(0, Number(payload.budget_amount || 0))
  if (!Number.isFinite(budgetAmount) || budgetAmount > 1000000000) throw bad(400, 'Enter a valid budget amount.')
  const currency = ['NGN', 'USD', 'GBP', 'EUR'].includes(String(payload.currency || 'NGN').toUpperCase())
    ? String(payload.currency || 'NGN').toUpperCase()
    : 'NGN'

  const startAt = payload.start_at ? new Date(payload.start_at) : null
  const endAt = payload.end_at ? new Date(payload.end_at) : null
  if (startAt && Number.isNaN(startAt.getTime())) throw bad(400, 'Invalid campaign start date.')
  if (endAt && Number.isNaN(endAt.getTime())) throw bad(400, 'Invalid campaign end date.')
  if (startAt && endAt && endAt <= startAt) throw bad(400, 'End date must be after start date.')

  // Also link into existing ad_campaigns when the advertiser record & legacy table exist.
  let linkedAdCampaignId = null
  if (business.linked_advertiser_id) {
    try {
      const { rows: exists } = await query("SELECT to_regclass('ad_campaigns') IS NOT NULL AS ok")
      if (exists[0]?.ok) {
        const res = await query(
          `INSERT INTO ad_campaigns (advertiser_id, title, target_location, target_work_type, request_key)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [
            business.linked_advertiser_id,
            title,
            targeting.location || null,
            targeting.niche || null,
            crypto.randomUUID(),
          ],
        )
        linkedAdCampaignId = res.rows[0]?.id || null
      }
    } catch {
      linkedAdCampaignId = null
    }
  }

  const { rows } = await query(
    `INSERT INTO business_campaigns
       (business_account_id, linked_ad_campaign_id, created_by, title, summary, objective,
        surfaces, targeting, media_url, cta_label, cta_url, budget_amount, currency,
        payment_status, status, start_at, end_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,'unpaid','draft',$14,$15)
     RETURNING *`,
    [
      businessId,
      linkedAdCampaignId,
      userId,
      title,
      summary,
      objective,
      JSON.stringify(surfaces),
      JSON.stringify(targeting),
      mediaUrl,
      ctaLabel,
      ctaUrl,
      budgetAmount,
      currency,
      startAt ? startAt.toISOString() : null,
      endAt ? endAt.toISOString() : null,
    ],
  )
  const campaign = rows[0]

  await logBusinessAudit(businessId, userId, 'campaign_created', 'business_campaign', campaign.id, {
    title,
    objective,
    surfaces,
    budget_amount: budgetAmount,
    currency,
  })
  return campaign
}

export async function updateBusinessCampaignStatus(businessId, userId, campaignId, nextAction) {
  if (!campaignId || !UUID_RE.test(String(campaignId))) throw bad(400, 'Invalid campaign ID.')
  const { isAdmin } = await requireBusinessAccess(businessId, userId, ['owner', 'admin', 'manager'])

  const { rows: found } = await query(
    `SELECT * FROM business_campaigns WHERE id = $1 AND business_account_id = $2 LIMIT 1`,
    [campaignId, businessId],
  )
  const campaign = found[0]
  if (!campaign) throw bad(404, 'Campaign not found in this business account.')

  let newStatus = campaign.status
  let paymentStatus = campaign.payment_status
  let reviewedBy = campaign.reviewed_by
  let reviewedAt = campaign.reviewed_at

  if (nextAction === 'submit') {
    if (!['draft', 'rejected'].includes(campaign.status)) throw bad(409, 'Only draft or rejected campaigns can be submitted for review.')
    newStatus = 'under_review'
  } else if (nextAction === 'pause') {
    if (!['active', 'approved'].includes(campaign.status)) throw bad(409, 'Only active or approved campaigns can be paused.')
    newStatus = 'paused'
  } else if (nextAction === 'resume') {
    if (campaign.status !== 'paused') throw bad(409, 'Only paused campaigns can be resumed.')
    newStatus = 'active'
  } else if (nextAction === 'approve') {
    if (!isAdmin) throw bad(403, 'Only platform administrators can approve campaigns for Sponsored placement.')
    newStatus = 'approved'
    reviewedBy = userId
    reviewedAt = new Date().toISOString()
  } else if (nextAction === 'activate') {
    if (!isAdmin && campaign.status !== 'approved') {
      throw bad(403, 'Campaign must be approved before activation.')
    }
    if (!isAdmin && Number(campaign.budget_amount || 0) > 0 && campaign.payment_status !== 'paid') {
      throw bad(409, 'Complete campaign payment before activating a budgeted campaign.')
    }
    newStatus = 'active'
  } else if (nextAction === 'mark_paid') {
    if (!isAdmin) throw bad(403, 'Only platform administrators can confirm payment settlement.')
    paymentStatus = 'paid'
  } else if (nextAction === 'reject') {
    if (!isAdmin) throw bad(403, 'Only platform administrators can reject campaigns.')
    newStatus = 'rejected'
    reviewedBy = userId
    reviewedAt = new Date().toISOString()
  } else {
    throw bad(400, 'Unsupported campaign status action.')
  }

  const { rows } = await query(
    `UPDATE business_campaigns
     SET status = $3,
         payment_status = $4,
         reviewed_by = $5,
         reviewed_at = $6,
         updated_at = NOW()
     WHERE id = $1 AND business_account_id = $2
     RETURNING *`,
    [campaignId, businessId, newStatus, paymentStatus, reviewedBy, reviewedAt],
  )

  await logBusinessAudit(businessId, userId, `campaign_${nextAction}`, 'business_campaign', campaignId, {
    from_status: campaign.status,
    to_status: newStatus,
    payment_status: paymentStatus,
  })
  return rows[0]
}

export async function addBusinessTeamMember(businessId, userId, payload = {}) {
  await requireBusinessAccess(businessId, userId, ['owner', 'admin'])
  const identifier = String(payload.username || payload.email || '').trim().replace(/^@/, '')
  if (!identifier) throw bad(400, 'Enter the team member username or email.')
  const role = ['admin', 'manager', 'member'].includes(payload.role) ? payload.role : 'member'

  const { rows: users } = await query(
    `SELECT id, full_name, username, email, avatar_url FROM users
     WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($1)
     LIMIT 1`,
    [identifier],
  )
  const target = users[0]
  if (!target) throw bad(404, 'No Chombutar account found for that username or email.')

  const permissions = defaultPermissionsForRole(role)
  const { rows } = await query(
    `INSERT INTO business_members (business_account_id, user_id, role, permissions, invited_by, status)
     VALUES ($1, $2, $3, $4::jsonb, $5, 'active')
     ON CONFLICT (business_account_id, user_id) DO UPDATE
       SET role = CASE WHEN business_members.role = 'owner' THEN 'owner' ELSE EXCLUDED.role END,
           permissions = CASE WHEN business_members.role = 'owner' THEN business_members.permissions ELSE EXCLUDED.permissions END,
           status = 'active',
           updated_at = NOW()
     RETURNING id, business_account_id, user_id, role, permissions, status, created_at`,
    [businessId, target.id, role, JSON.stringify(permissions), userId],
  )

  await logBusinessAudit(businessId, userId, 'team_member_added', 'business_member', target.id, {
    username: target.username,
    role: rows[0].role,
  })

  return {
    ...rows[0],
    full_name: target.full_name,
    username: target.username,
    avatar_url: target.avatar_url || null,
  }
}

export async function updateBusinessTeamMemberRole(businessId, userId, targetUserId, nextRole) {
  await requireBusinessAccess(businessId, userId, ['owner', 'admin'])
  if (!UUID_RE.test(String(targetUserId || ''))) throw bad(400, 'Invalid team member ID.')
  if (!['admin', 'manager', 'member'].includes(nextRole)) throw bad(400, 'Choose a valid role.')

  const { rows: existing } = await query(
    `SELECT role FROM business_members WHERE business_account_id = $1 AND user_id = $2 AND status = 'active' LIMIT 1`,
    [businessId, targetUserId],
  )
  if (!existing.length) throw bad(404, 'Team member not found.')
  if (existing[0].role === 'owner') throw bad(409, 'Owner role cannot be downgraded here.')

  const permissions = defaultPermissionsForRole(nextRole)
  const { rows } = await query(
    `UPDATE business_members
     SET role = $3, permissions = $4::jsonb, updated_at = NOW()
     WHERE business_account_id = $1 AND user_id = $2
     RETURNING id, business_account_id, user_id, role, permissions, status`,
    [businessId, targetUserId, nextRole, JSON.stringify(permissions)],
  )
  await logBusinessAudit(businessId, userId, 'team_member_role_updated', 'business_member', targetUserId, {
    from_role: existing[0].role,
    to_role: nextRole,
  })
  return rows[0]
}

export async function removeBusinessTeamMember(businessId, userId, targetUserId) {
  await requireBusinessAccess(businessId, userId, ['owner', 'admin'])
  if (!UUID_RE.test(String(targetUserId || ''))) throw bad(400, 'Invalid team member ID.')

  const { rows: existing } = await query(
    `SELECT role FROM business_members WHERE business_account_id = $1 AND user_id = $2 AND status = 'active' LIMIT 1`,
    [businessId, targetUserId],
  )
  if (!existing.length) throw bad(404, 'Team member not found.')
  if (existing[0].role === 'owner') throw bad(409, 'The business owner cannot be removed.')

  await query(
    `UPDATE business_members SET status = 'revoked', updated_at = NOW()
     WHERE business_account_id = $1 AND user_id = $2`,
    [businessId, targetUserId],
  )
  await logBusinessAudit(businessId, userId, 'team_member_removed', 'business_member', targetUserId, {
    removed_role: existing[0].role,
  })
  return { removed: true }
}

export async function createBusinessMessage(businessId, userId, payload = {}) {
  await requireBusinessAccess(businessId, userId, BUSINESS_ROLES)
  const kind = ['support', 'communication', 'notification'].includes(payload.kind) ? payload.kind : 'support'
  const subject = cleanText(payload.subject, 120, 'Subject', true)
  const body = cleanText(payload.body, 2000, 'Message', true)

  const { rows } = await query(
    `INSERT INTO business_messages (business_account_id, sender_user_id, kind, subject, body, status)
     VALUES ($1, $2, $3, $4, $5, 'open')
     RETURNING *`,
    [businessId, userId, kind, subject, body],
  )
  await logBusinessAudit(businessId, userId, `message_${kind}_created`, 'business_message', rows[0].id, { subject })
  return rows[0]
}

export async function recordBusinessTransactionIntent(businessId, userId, payload = {}) {
  await requireBusinessAccess(businessId, userId, ['owner', 'admin'])
  const amount = Math.max(0, Number(payload.amount || 0))
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000000) {
    throw bad(400, 'Enter a valid positive amount.')
  }
  const currency = ['NGN', 'USD', 'GBP', 'EUR'].includes(String(payload.currency || 'NGN').toUpperCase())
    ? String(payload.currency || 'NGN').toUpperCase()
    : 'NGN'
  const txType = ['campaign_funding', 'sponsorship'].includes(payload.tx_type) ? payload.tx_type : 'campaign_funding'
  const campaignId = payload.campaign_id && UUID_RE.test(String(payload.campaign_id)) ? payload.campaign_id : null
  const description = cleanText(payload.description || `Pending ${txType.replace('_', ' ')}`, 240, 'Description')
  const reference = `BIZ-${crypto.randomBytes(6).toString('hex').toUpperCase()}`

  if (campaignId) {
    const { rows: owns } = await query(
      `SELECT id FROM business_campaigns WHERE id = $1 AND business_account_id = $2 LIMIT 1`,
      [campaignId, businessId],
    )
    if (!owns.length) throw bad(404, 'Campaign does not belong to this business account.')
  }

  const { rows } = await query(
    `INSERT INTO business_transactions
       (business_account_id, campaign_id, actor_user_id, amount, currency, tx_type, status, reference, description)
     VALUES ($1,$2,$3,$4,$5,$6,'pending',$7,$8)
     RETURNING *`,
    [businessId, campaignId, userId, amount, currency, txType, reference, description],
  )
  await logBusinessAudit(businessId, userId, 'transaction_created', 'business_transaction', rows[0].id, {
    amount,
    currency,
    reference,
    tx_type: txType,
  })
  return rows[0]
}

/**
 * Authorized talent discovery for Business / Advertiser accounts.
 * NEVER exposes private emails, phones, NINs, wallets, or private preferences.
 */
export async function listAuthorizedTalentDiscovery(businessId, userId, { q = '', limit = 18 } = {}) {
  await requireBusinessAccess(businessId, userId, BUSINESS_ROLES)
  const search = String(q || '').trim().toLowerCase().slice(0, 80)
  const safeLim = Math.max(1, Math.min(40, Number(limit) || 18))
  const params = [safeLim]
  let where = `WHERE COALESCE(u.username, '') <> '' AND COALESCE(to_jsonb(u)->>'account_kind', 'individual') <> 'business_only'`
  if (search) {
    params.push(`%${search}%`)
    where += ` AND (LOWER(u.full_name) LIKE $2 OR LOWER(u.username) LIKE $2 OR LOWER(COALESCE(u.headline, '')) LIKE $2 OR LOWER(COALESCE(u.lga, '')) LIKE $2)`
  }
  const { rows } = await query(
    `SELECT u.id, u.full_name, u.username, u.avatar_url, u.lga, u.country,
            (to_jsonb(u)->>'headline') AS headline,
            u.role
     FROM users u
     ${where}
     ORDER BY u.created_at DESC
     LIMIT $1`,
    params,
  )
  return rows.map((r) => ({
    id: r.id,
    full_name: r.full_name,
    username: r.username,
    avatar_url: r.avatar_url || null,
    headline: r.headline || '',
    location: [r.lga, r.country].filter(Boolean).join(', '),
    profile_path: `/profile/${encodeURIComponent(r.username)}`,
  }))
}

/**
 * Public read endpoint for approved, active Sponsored placements across
 * permitted platform surfaces (Home, Showroom, Bentofield, Hits & Vibes, Matches).
 * Respects approval status, schedule, and payment status (paid or zero-budget promo).
 * Always tagged clearly as Sponsored with business attribution only.
 */
export async function listSponsoredPlacements(surface = 'home', limit = 4) {
  await ensureBusinessSchema()
  const cleanSurface = CAMPAIGN_SURFACES.includes(String(surface || '').toLowerCase())
    ? String(surface).toLowerCase()
    : 'home'
  const safeLim = Math.max(1, Math.min(12, Number(limit) || 4))

  const { rows } = await query(
    `SELECT c.id, c.title, c.summary, c.objective, c.media_url, c.cta_label, c.cta_url,
            c.surfaces, c.start_at, c.end_at, c.status, c.payment_status,
            b.id AS business_account_id, b.business_name, b.slug AS business_slug,
            b.logo_url AS business_logo_url, b.category AS business_category,
            b.verification_status
     FROM business_campaigns c
     JOIN business_accounts b ON b.id = c.business_account_id
     WHERE b.status = 'active'
       AND c.status = 'active'
       AND (c.budget_amount = 0 OR c.payment_status = 'paid')
       AND (c.start_at IS NULL OR c.start_at <= NOW())
       AND (c.end_at IS NULL OR c.end_at >= NOW())
       AND c.surfaces ? $1
     ORDER BY c.updated_at DESC
     LIMIT $2`,
    [cleanSurface, safeLim],
  )

  return rows.map((r) => ({
    id: r.id,
    is_sponsored: true,
    label: 'Sponsored',
    surface: cleanSurface,
    title: r.title,
    summary: r.summary,
    objective: r.objective,
    media_url: r.media_url || null,
    cta_label: r.cta_label || 'Learn more',
    cta_url: r.cta_url || null,
    business_account_id: r.business_account_id,
    business_name: r.business_name,
    business_slug: r.business_slug,
    business_logo_url: r.business_logo_url || null,
    business_category: r.business_category || 'Business',
    verified: r.verification_status === 'verified',
  }))
}

export async function recordSponsoredPlacementEvent(campaignId, eventType = 'impression') {
  if (!campaignId || !UUID_RE.test(String(campaignId))) return { recorded: false }
  await ensureBusinessSchema()
  const col = eventType === 'click' ? 'clicks' : eventType === 'conversion' ? 'conversions' : 'impressions'
  const { rowCount } = await query(
    `UPDATE business_campaigns SET ${col} = ${col} + 1, updated_at = updated_at
     WHERE id = $1 AND status = 'active'`,
    [campaignId],
  )
  return { recorded: rowCount > 0 }
}

export async function getPublicBusinessProfile(slugOrId) {
  await ensureBusinessSchema()
  const key = String(slugOrId || '').trim()
  if (!key) throw bad(400, 'Business identifier required.')
  const isUuid = UUID_RE.test(key)
  const { rows } = await query(
    `SELECT id, business_name, slug, category, description, logo_url, cover_url,
            website, country, location, status, verification_status, created_at
     FROM business_accounts
     WHERE ${isUuid ? 'id = $1::uuid' : 'slug = $1'} AND status = 'active'
     LIMIT 1`,
    [key],
  )
  if (!rows.length) throw bad(404, 'Business profile not found.')
  const business = rows[0]
  const { rows: campaigns } = await query(
    `SELECT id, title, summary, objective, media_url, cta_label, cta_url, surfaces
     FROM business_campaigns
     WHERE business_account_id = $1 AND status = 'active'
       AND (budget_amount = 0 OR payment_status = 'paid')
       AND (start_at IS NULL OR start_at <= NOW())
       AND (end_at IS NULL OR end_at >= NOW())
     ORDER BY updated_at DESC LIMIT 12`,
    [business.id],
  )
  return {
    business,
    active_sponsored_campaigns: campaigns.map((c) => ({ ...c, is_sponsored: true, label: 'Sponsored' })),
  }
}
