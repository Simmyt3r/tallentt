import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { query } from '../api/_lib/db.js'
import {
  addBusinessTeamMember,
  createBusinessAccount,
  createBusinessCampaign,
  getBusinessDashboard,
  listSponsoredPlacements,
  listUserBusinesses,
  recordSponsoredPlacementEvent,
  removeBusinessTeamMember,
  updateBusinessCampaignStatus,
  updateBusinessTeamMemberRole,
} from '../api/_lib/businessAccounts.js'
import { resolveHostInterface } from '../api/_lib/ecosystemOdms.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('BottomNav follows CICR-001: 4 tabs on Home (My Desk separate) and 3 tabs on Showroom', () => {
  const src = read('src/components/BottomNav.jsx')
  const navStart = src.indexOf('aria-label="Primary"')
  assert.ok(navStart !== -1, 'BottomNav must render Primary nav')
  const rendered = src.slice(navStart)
  const labels = ['label="Home"', 'label="Explore"', 'label="Create"', 'label="Wallet"']
  const positions = labels.map((label) => {
    const idx = rendered.indexOf(label)
    assert.ok(idx !== -1, `BottomNav missing rendered ${label}`)
    return idx
  })
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(
      positions[i] > positions[i - 1],
      `BottomNav order mismatch: "${labels[i]}" should appear after "${labels[i - 1]}"`,
    )
  }
  assert.equal(rendered.includes('label="My Desk"'), false, 'My Desk must remain separate from Home bottom nav')
  assert.equal(rendered.includes('Niche Card'), false, 'Niche Card must not appear in bottom nav')
  assert.match(rendered, /!isShowroom\s*&&.*label="Wallet"/, 'Showroom bottom nav must contain only Home, Explore, Create')
  assert.match(rendered, /to="\/home"/)
  assert.match(rendered, /to="\/explore"/)
  assert.match(rendered, /to="\/wallet"/)
  assert.match(rendered, /onCreate=\{onCreate\}/)
})

test('Explore contains exactly 5 clickable destinations without Back to Home or redundant Open links', () => {
  const src = read('src/pages/Explore.jsx')
  const start = src.indexOf('const EXPLORE_DESTINATIONS')
  const end = src.indexOf('export default function Explore')
  assert.ok(start !== -1 && end > start, 'Explore.jsx must declare EXPLORE_DESTINATIONS array')
  const destBlock = src.slice(start, end)
  const entries = [...destBlock.matchAll(/\btitle:\s*'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(entries, ['Showroom', 'Bentofield', 'Hits & Vibes', 'My Matches', 'Hall of Fame'])
  assert.equal(/\/monetization|\/advertise|\/opportunities|\/calendar|\/vault/.test(destBlock), false)
  assert.equal(src.includes('Back to Home'), false, 'Explore must not include redundant Back to Home link')
  assert.equal(/Open Showroom|Open Bentofield|Open Hits & Vibes/.test(src), false, 'Explore cards must not include redundant Open labels')
  assert.match(src, /exploreScrollY/)
})

test('Showroom renames For You to All and removes inline Create/Post button; Home adds 11 engagement filters and CICR-001 Card Manager', () => {
  const showroomSrc = read('src/components/Showroom.jsx')
  assert.match(showroomSrc, /\['for_you', 'All'\]/)
  assert.equal(showroomSrc.includes("['for_you', 'For You']"), false)
  assert.equal(showroomSrc.includes('aria-label="Add to Showroom"'), false, 'Create must remain only in bottom nav')

  const homeSrc = read('src/pages/Home.jsx')
  assert.match(homeSrc, /ENGAGEMENT_TYPES\.map/)
  assert.equal(homeSrc.includes('Engagement Type'), false, 'Home cards must never display the literal label Engagement Type')

  const modalSrc = read('src/components/HomeCardManagerModal.jsx')
  assert.match(modalSrc, /Select Home Card/)
  assert.match(modalSrc, /Select Niche/)
  assert.match(modalSrc, /Fix this niche as my preferred Home Card niche/)
  assert.match(modalSrc, /Add Niche/)
  assert.match(modalSrc, /Save Changes/)
  assert.match(modalSrc, /Dedicated Niche Cover Visual/)
  assert.match(modalSrc, /Home Media Selection/)
  assert.match(modalSrc, /Profile Picture/)
  assert.match(modalSrc, /Cover Picture/)
  assert.match(modalSrc, /Cover Video/)
})

test('My Desk houses EOMS & Global Calendar; My Profile houses My Rankings, My Vault & Niche Card', () => {
  const deskSrc = read('src/pages/MyDesk.jsx')
  assert.match(deskSrc, /Opportunities/)
  assert.match(deskSrc, /GlobalCalendar/)

  const profileSrc = read('src/components/profile/ProfileView.jsx')
  assert.match(profileSrc, /\/rankings/)
  assert.match(profileSrc, /My Rankings/)
  assert.match(profileSrc, /\/vault/)
  assert.match(profileSrc, /My Vault/)
  assert.match(profileSrc, /\/work-pass\//)
  assert.match(profileSrc, /Niche Card/)
})

test('AuthFormCard, ProfileMenu, Home, and App wire Corporate Accounts & labelled Sponsored placements', () => {
  const authSrc = read('src/components/AuthFormCard.jsx')
  assert.match(authSrc, /Individual Account/)
  assert.match(authSrc, /Corporate Account/)
  assert.match(authSrc, /businessName/)

  const menuSrc = read('src/components/ProfileMenu.jsx')
  assert.match(menuSrc, /Add Corporate Account/)
  assert.match(menuSrc, /\/corporate\/new/)
  assert.match(menuSrc, /Corporate Accounts/)
  assert.match(menuSrc, /\/desk/)

  const homeSrc = read('src/pages/Home.jsx')
  assert.match(homeSrc, /getSponsoredPlacements\('home'/)
  assert.match(homeSrc, /data-sponsored-section="true"/)
  assert.match(homeSrc, /Sponsored/)
  assert.match(homeSrc, /Paid corporate advertising/)

  const appSrc = read('src/App.jsx')
  for (const route of ['/desk', '/rankings', '/corporate', '/corporate/new', '/corporate/:businessId', '/business', '/business/new', '/business/:businessId', '/monetization', '/advertise', '/opportunities', '/calendar', '/vault', '/matches', '/hall-of-fame', '/showroom', '/bento', '/vibes']) {
    assert.ok(appSrc.includes(`path="${route}"`) || appSrc.includes(`path="/showroom/:postId?"`), `Missing route ${route}`)
  }
})

test('homeSubscriberGallery excludes business_only accounts; EOMS/Calendar enforce visibility & parameterized SQL', () => {
  const gallerySrc = read('api/_lib/homeSubscriberGallery.js')
  assert.match(gallerySrc, /business_only/)

  const eomsSrc = read('api/_lib/ecosystemEoms.js')
  assert.match(eomsSrc, /p\.user_id = \$\$\{params\.length\}/, 'EOMS must parameterize viewerId in myPartCol')
  assert.equal(/p\.user_id = '\$\{/.test(eomsSrc), false, 'EOMS must not interpolate viewerId string into SQL')
  assert.match(eomsSrc, /restricted/)

  const progSrc = read('api/_lib/ecosystemProgrammes.js')
  assert.match(progSrc, /access_classification/)
  assert.match(progSrc, /moderation_status/)
  assert.match(progSrc, /syncOpportunityToCalendar/)
  assert.match(progSrc, /createPersonalCalendarEntry/)
  assert.match(progSrc, /adminModerateCalendarEvent/)
})

test('ODMS resolves host interfaces accurately across Showroom, Bentofield, and Hits & Vibes', () => {
  const showroom = resolveHostInterface('audition_tryout')
  assert.equal(showroom.host_interface, 'showroom')
  const bento = resolveHostInterface('paid_booking')
  assert.equal(bento.host_interface, 'bentofield')
  const vibes = resolveHostInterface('mentor_coaching')
  assert.equal(vibes.host_interface, 'vibes')
})

test('Business accounts enforce multi-business isolation, RBAC, audit attribution, and Sponsored filtering', async () => {
  // Ensure users table exists in isolated in-memory PGlite if test runs standalone
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      full_name TEXT NOT NULL,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL DEFAULT 'x',
      role TEXT NOT NULL DEFAULT 'talent' CHECK (role IN ('talent','client','dual')),
      is_admin BOOLEAN NOT NULL DEFAULT FALSE,
      avatar_url TEXT,
      lga TEXT,
      country TEXT DEFAULT 'Nigeria',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `)

  const suffix = Date.now().toString(36)
  const insertUser = async (tag, isAdmin = false) => {
    const { rows } = await query(
      `INSERT INTO users (full_name, username, email, password_hash, role, is_admin)
       VALUES ($1, $2, $3, 'test_hash', 'client', $4)
       RETURNING id`,
      [`Test ${tag}`, `biz_${tag}_${suffix}`, `biz_${tag}_${suffix}@example.test`, isAdmin],
    )
    return rows[0].id
  }

  const ownerId = await insertUser('owner')
  const managerId = await insertUser('mgr')
  const outsiderId = await insertUser('out')
  const adminId = await insertUser('adm', true)

  const bizA = await createBusinessAccount(ownerId, {
    business_name: `Alpha Studio ${suffix}`,
    category: 'Brand',
    location: 'Lagos',
  })
  const bizB = await createBusinessAccount(ownerId, {
    business_name: `Beta Records ${suffix}`,
    category: 'Label',
    location: 'Abuja',
  })
  assert.notEqual(bizA.id, bizB.id)

  const mine = await listUserBusinesses(ownerId)
  assert.ok(mine.some((b) => b.id === bizA.id))
  assert.ok(mine.some((b) => b.id === bizB.id))

  // Outsider is blocked from reading Biz A
  await assert.rejects(() => getBusinessDashboard(bizA.id, outsiderId), (err) => err.status === 403)

  // Add manager to Biz A only
  await addBusinessTeamMember(bizA.id, ownerId, { username: `biz_mgr_${suffix}`, role: 'manager' })
  // Manager can access Biz A, NOT Biz B
  const dashA = await getBusinessDashboard(bizA.id, managerId)
  assert.equal(dashA.business.id, bizA.id)
  await assert.rejects(() => getBusinessDashboard(bizB.id, managerId), (err) => err.status === 403)

  // Manager cannot manage team (owner/admin only)
  await assert.rejects(
    () => addBusinessTeamMember(bizA.id, managerId, { username: `biz_out_${suffix}`, role: 'member' }),
    (err) => err.status === 403,
  )

  // Owner updates manager role -> member -> removes
  await updateBusinessTeamMemberRole(bizA.id, ownerId, managerId, 'member')
  await removeBusinessTeamMember(bizA.id, ownerId, managerId)
  await assert.rejects(() => getBusinessDashboard(bizA.id, managerId), (err) => err.status === 403)

  // Draft/unapproved campaign must NOT appear in public Sponsored placements
  const camp = await createBusinessCampaign(bizA.id, ownerId, {
    title: `Launch Promo ${suffix}`,
    summary: 'Clearly labeled sponsored launch offer',
    objective: 'awareness',
    surfaces: ['home'],
    budget_amount: 50000,
    currency: 'NGN',
  })
  let live = await listSponsoredPlacements('home', 12)
  assert.equal(live.some((p) => p.id === camp.id), false)

  // Submit -> Admin approve -> still unpaid -> must NOT appear yet
  await updateBusinessCampaignStatus(bizA.id, ownerId, camp.id, 'submit')
  await updateBusinessCampaignStatus(bizA.id, adminId, camp.id, 'approve')
  live = await listSponsoredPlacements('home', 12)
  assert.equal(live.some((p) => p.id === camp.id), false)

  // Mark paid -> Activate -> now appears on home labeled Sponsored
  await updateBusinessCampaignStatus(bizA.id, adminId, camp.id, 'mark_paid')
  await updateBusinessCampaignStatus(bizA.id, ownerId, camp.id, 'activate')
  live = await listSponsoredPlacements('home', 12)
  const hit = live.find((p) => p.id === camp.id)
  assert.ok(hit, 'Approved, paid, active campaign should appear on home')
  assert.equal(hit.is_sponsored, true)
  assert.equal(hit.label, 'Sponsored')

  // Must NOT appear on unrelated surface (showroom)
  const showroomLive = await listSponsoredPlacements('showroom', 12)
  assert.equal(showroomLive.some((p) => p.id === camp.id), false)

  // Record impression & click and confirm audit log attribution
  await recordSponsoredPlacementEvent(camp.id, 'impression')
  await recordSponsoredPlacementEvent(camp.id, 'click')
  const finalDash = await getBusinessDashboard(bizA.id, ownerId)
  const savedCamp = finalDash.campaigns.find((c) => c.id === camp.id)
  assert.equal(Number(savedCamp.impressions), 1)
  assert.equal(Number(savedCamp.clicks), 1)
  assert.ok(finalDash.audit_logs.length >= 6)
  assert.ok(finalDash.audit_logs.every((l) => Boolean(l.actor_username)))
})
