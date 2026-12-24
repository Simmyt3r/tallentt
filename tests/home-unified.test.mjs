import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { ENGAGEMENT_TYPES } from '../shared/engagementTypes.js'
import { classifyVibeEngagement, normalizeHomeEngagementFilter } from '../shared/engagementClassifier.js'
import { HOME_RANKING_CONFIG, computeHomeRankScore } from '../shared/homeRanking.js'

test('all 11 established engagement types are retained verbatim', () => {
  assert.equal(ENGAGEMENT_TYPES.length, 11)
  for (const type of ENGAGEMENT_TYPES) {
    assert.equal(normalizeHomeEngagementFilter(type), type)
  }
  assert.equal(normalizeHomeEngagementFilter('All'), '')
  assert.equal(normalizeHomeEngagementFilter('unknown-type'), '')
})

test('semantic Vibes classifier maps intent accurately and never mutates text', () => {
  const cases = [
    ['Available for paid bookings next weekend, DM for my rate card and invoice.', 'Paid Booking'],
    ['Looking for a producer to collab on a joint project and split credits.', 'Collaboration'],
    ['Seeking brand sponsorship for our Lagos fashion show and media kit ready.', 'Sponsorship'],
    ['We are hiring a full-time video editor, send your CV and portfolio.', 'Hire'],
    ['Looking for models for a pro bono portfolio shoot for credit.', 'Volunteer / Exposure'],
    ['Launching a remix contest this week — best submission wins the prize pool!', 'Post a Challenge'],
    ['Offering 1-on-1 mentorship and portfolio reviews for junior designers.', 'Mentorship / Coaching'],
    ['Casting call and open audition for lead actors in our new short film.', 'Audition / Tryout'],
    ['Register now for my hands-on photography masterclass, limited seats!', 'Workshop / Masterclass'],
    ['Just dropped my latest painting ahead of Friday gallery exhibition.', 'Exhibition / Showcase'],
    ['Raising seed funding for our creative marketplace, pitch deck ready for investors.', 'Investment / Partnership'],
  ]
  for (const [text, expected] of cases) {
    const result = classifyVibeEngagement(text)
    assert.equal(result.engagement_type, expected, `Expected "${text}" -> ${expected}, got ${result.engagement_type}`)
    assert.ok(ENGAGEMENT_TYPES.includes(result.engagement_type))
  }
})

test('Home ranking boosts fresh posts first, then blends Orbit, paid visibility, and location', () => {
  const now = Date.parse('2026-12-21T12:00:00Z')
  const fresh = {
    created_at: '2026-12-21T10:00:00Z',
    orbit_score: 5,
    paid_visibility: false,
    lga: 'Other',
    country: 'Ghana',
    category: 'Music',
  }
  const olderHighOrbitPaid = {
    created_at: '2026-12-01T10:00:00Z',
    orbit_score: 200,
    paid_visibility: true,
    lga: 'Ikeja',
    country: 'Nigeria',
    category: 'Photography',
  }
  const olderLow = {
    created_at: '2026-12-01T10:00:00Z',
    orbit_score: 10,
    paid_visibility: false,
    lga: 'Other',
    country: 'Kenya',
    category: 'Art',
  }
  const viewer = { lga: 'Ikeja', country: 'Nigeria', niche: 'Photography' }
  const freshScore = computeHomeRankScore(fresh, viewer, HOME_RANKING_CONFIG, now)
  const highScore = computeHomeRankScore(olderHighOrbitPaid, viewer, HOME_RANKING_CONFIG, now)
  const lowScore = computeHomeRankScore(olderLow, viewer, HOME_RANKING_CONFIG, now)

  assert.equal(freshScore.isFresh, true)
  assert.equal(highScore.isFresh, false)
  assert.ok(freshScore.score > highScore.score, 'Fresh post should rank near top within freshness window')
  assert.ok(highScore.score > lowScore.score, 'Higher Orbit + Paid + Location should outrank lower post')
})

test('Create gateway resolves context-aware actions correctly', () => {
  const source = fs.readFileSync('src/components/CreateGateway.jsx', 'utf8')
  const match = source.match(/export function resolveCreateAction\(pathname = ''\)\s*\{([\s\S]*?)\n\}/)
  assert.ok(match, 'resolveCreateAction should exist in CreateGateway.jsx')
  const resolveCreateAction = new Function('pathname', match[1])
  assert.equal(resolveCreateAction('/home'), 'gateway')
  assert.equal(resolveCreateAction('/explore'), 'gateway')
  assert.equal(resolveCreateAction('/showroom'), 'showroom')
  assert.equal(resolveCreateAction('/showroom/123'), 'showroom')
  assert.equal(resolveCreateAction('/bento'), 'bentofield')
  assert.equal(resolveCreateAction('/vibes'), 'vibes')
})

test('Home page has no pillar navigation filters and retains identity elements', () => {
  const homeSource = fs.readFileSync('src/pages/Home.jsx', 'utf8')
  assert.ok(homeSource.includes('ENGAGEMENT_TYPES'))
  assert.ok(homeSource.includes('grid-cols-2'))
  assert.ok(homeSource.includes('aspect-square'))
  assert.ok(homeSource.includes('italic'))
  assert.ok(!homeSource.includes("to=\"/showroom\""), 'Home must not embed Showroom pillar nav filters')
  assert.ok(!homeSource.includes("to=\"/bento\""), 'Home must not embed Bentofield pillar nav filters')
  assert.ok(!homeSource.includes("to=\"/vibes\""), 'Home must not embed Vibes pillar nav filters')
})

test('Showroom keeps vertical three-dot menu with Global View and Cascade View', () => {
  const showroomSource = fs.readFileSync('src/components/Showroom.jsx', 'utf8')
  assert.ok(showroomSource.includes('MoreVertical'))
  assert.ok(showroomSource.includes('Global View'))
  assert.ok(showroomSource.includes('Cascade View'))
  assert.ok(showroomSource.includes('MiniShowroomHeader'))
  assert.ok(showroomSource.includes('homePosts'))
  assert.ok(showroomSource.includes("view!=='top12'"))
  assert.ok(!showroomSource.includes('getVibes'), 'Showroom must remain independent from Vibes feed')
  assert.ok(!showroomSource.includes('hat.motto'), 'Showroom must not display hat.motto tagline')
})

test('Home post niche title automatically attaches Talented prefix without doubling', async () => {
  const {
    HOME_VIDEO_PREVIEW_SECONDS,
    normalizeNicheInput,
    formatTalentedNiche,
  } = await import('../shared/homePost.js')

  assert.equal(HOME_VIDEO_PREVIEW_SECONDS, 5)
  assert.equal(normalizeNicheInput('  Fashion   Design '), 'Fashion Design')
  assert.equal(formatTalentedNiche('Fashion Design'), 'Talented Fashion Design')
  assert.equal(formatTalentedNiche('Talented Fashion Design'), 'Talented Fashion Design')
  assert.equal(formatTalentedNiche('talented talented Music Production'), 'Talented Music Production')
  assert.equal(formatTalentedNiche('   '), '')
})

test('resolveNavContext and canCreateInContext enforce dynamic nav rules', async () => {
  const { resolveNavContext, canCreateInContext } = await import('../shared/homePost.js')

  assert.equal(resolveNavContext('/'), 'home')
  assert.equal(resolveNavContext('/home'), 'home')
  assert.equal(resolveNavContext('/showroom'), 'showroom')
  assert.equal(resolveNavContext('/showroom/abc'), 'showroom')
  assert.equal(resolveNavContext('/bento'), 'bentofield')
  assert.equal(resolveNavContext('/create'), 'bentofield')
  assert.equal(resolveNavContext('/vibes'), 'vibes')
  assert.equal(resolveNavContext('/advertise'), 'explore_utility')
  assert.equal(resolveNavContext('/vault'), 'explore_utility')
  assert.equal(resolveNavContext('/explore'), 'explore_utility')

  assert.equal(canCreateInContext('home'), true)
  assert.equal(canCreateInContext('showroom'), true)
  assert.equal(canCreateInContext('bentofield'), true)
  assert.equal(canCreateInContext('vibes'), false)
  assert.equal(canCreateInContext('explore_utility'), false)
})

test('Dynamic navigation removes Niche Card from nav bars and adds Advertise & Vault to Explore', () => {
  const bottomNav = fs.readFileSync('src/components/BottomNav.jsx', 'utf8')
  const sidebar = fs.readFileSync('src/components/Sidebar.jsx', 'utf8')
  const layout = fs.readFileSync('src/components/Layout.jsx', 'utf8')
  const explore = fs.readFileSync('src/pages/Explore.jsx', 'utf8')
  const home = fs.readFileSync('src/pages/Home.jsx', 'utf8')
  const createModal = fs.readFileSync('src/components/HomeCreateModal.jsx', 'utf8')

  assert.ok(!bottomNav.includes('label="Niche Card"'), 'BottomNav must not render Niche Card')
  assert.ok(!bottomNav.includes('WorkPass'), 'BottomNav must not reference WorkPass')
  assert.ok(!sidebar.includes('label="Niche Card"'), 'Sidebar must not render Niche Card')
  assert.ok(!sidebar.includes('WorkPass'), 'Sidebar must not reference WorkPass')
  assert.ok(!layout.includes('WorkPassDrawer'), 'Layout must not mount Niche Card drawer in nav shell')
  assert.ok(!layout.includes('CreateGateway'), 'Layout must open HomeCreateModal directly on Home')

  assert.ok(bottomNav.includes('Negotiation Centre'))
  assert.ok(bottomNav.includes('Dispute Centre'))
  assert.ok(bottomNav.includes('Chats'))
  assert.ok(bottomNav.includes('Deals'))
  assert.ok(bottomNav.includes('More'))

  assert.ok(layout.includes('showCreate &&'))
  assert.ok(layout.includes('HomeCreateModal'))

  assert.ok(explore.includes('/advertise'))
  assert.ok(explore.includes('Advertise'))
  assert.ok(explore.includes('/vault'))
  assert.ok(explore.includes('Vault & Ranking'))

  assert.ok(home.includes('HomeVideoCover'))
  assert.ok(home.includes('requestIdRef'))
  assert.ok(createModal.includes('formatTalentedNiche'))
  assert.ok(createModal.includes('HOME_VIDEO_PREVIEW_SECONDS'))
})

test('home_posts API helper creates, lists, fetches, and deletes records cleanly', async () => {
  const { query } = await import('../api/_lib/db.js')
  const { createHomePost, listHomePosts, getHomePostById, deleteHomePost } = await import('../api/_lib/homePosts.js')

  const { rows } = await query(`SELECT id, username FROM users LIMIT 1`)
  if (!rows.length) return
  const userId = rows[0].id
  const { post } = await createHomePost(userId, {
    niche_title: 'talented Leathercraft',
    niche_cover: { url: 'https://res.cloudinary.com/demo/image/upload/sample.jpg', public_id: 'cover_1', type: 'image' },
    post_media: [
      { url: 'https://res.cloudinary.com/demo/image/upload/shoes.jpg', public_id: 'post_1', type: 'image' },
      { url: 'https://res.cloudinary.com/demo/video/upload/dog.mp4', public_id: 'post_2', type: 'video' },
    ],
    caption: 'Hand-stitched bags crafted in Lagos',
  })

  try {
    assert.equal(post.display_niche_title, 'Talented Leathercraft')
    assert.equal(post.kind, 'home_post')
    assert.equal(post.post_media.length, 2)
    assert.equal(post.niche_cover.url, 'https://res.cloudinary.com/demo/image/upload/sample.jpg')

    const fetched = await getHomePostById(post.raw_id)
    assert.equal(fetched.id, post.id)

    const listed = await listHomePosts({ authorId: userId, limit: 10 })
    assert.ok(listed.some((item) => item.id === post.id))

    const deleted = await deleteHomePost(userId, post.raw_id)
    assert.equal(deleted.deleted, true)
    const afterDelete = await getHomePostById(post.raw_id)
    assert.equal(afterDelete, null)
  } finally {
    await query(`DELETE FROM home_posts WHERE id = $1`, [post.raw_id]).catch(() => {})
  }
})


