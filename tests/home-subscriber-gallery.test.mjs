import test from 'node:test'
import assert from 'node:assert/strict'
import {
  classifyParticipationIdentities,
  collapseEngagementTypes,
  computeSubscriberCardRank,
  computeTrendingNiche,
  resolveCardMedia,
} from '../shared/homeSubscriber.js'
import { query } from '../api/_lib/db.js'
import {
  getHomeSubscriberGallery,
  getPublicSubscriberNiches,
  recalculateTrendingNiches,
  saveHomeCardMedia,
  toggleClientIdentity,
  trackNicheEvent,
  upsertSubscriberNiche,
} from '../api/_lib/homeSubscriberGallery.js'

test('classifyParticipationIdentities supports non-mutually-exclusive identities', () => {
  assert.deepEqual(classifyParticipationIdentities({ hasTalentNiche: false, hasClientActivity: false }), ['guest'])
  assert.deepEqual(classifyParticipationIdentities({ hasTalentNiche: true, hasClientActivity: false }), ['talent'])
  assert.deepEqual(classifyParticipationIdentities({ hasTalentNiche: false, hasClientActivity: true }), ['client'])
  assert.deepEqual(classifyParticipationIdentities({ hasTalentNiche: true, hasClientActivity: true }), ['talent', 'client'])
})

test('resolveCardMedia strictly uses profile/cover media and never post media', () => {
  const chosenVideo = resolveCardMedia({
    preferredKind: 'cover_video',
    avatarUrl: 'https://example.com/avatar.jpg',
    coverPhotoUrl: 'https://example.com/cover.jpg',
    coverVideoUrl: 'https://example.com/cover.mp4',
  })
  assert.equal(chosenVideo.kind, 'cover_video')
  assert.equal(chosenVideo.type, 'video')
  assert.equal(chosenVideo.url, 'https://example.com/cover.mp4')
  assert.equal(chosenVideo.poster_url, 'https://example.com/cover.jpg')

  const none = resolveCardMedia({
    preferredKind: 'cover_photo',
    avatarUrl: null,
    coverPhotoUrl: null,
    coverVideoUrl: null,
  })
  assert.equal(none, null)
})

test('computeTrendingNiche handles single niche, weighted switch, hysteresis, and low-evidence fallback', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')

  // Single niche auto-selected with Talented prefix
  const single = computeTrendingNiche(
    [{ id: 'n1', niche_title: 'Tailor', created_at: '2026-12-01T00:00:00Z' }],
    { nowMs: now },
  )
  assert.equal(single.trendingNiche.display_title, 'Talented Tailor')
  assert.equal(single.additionalCount, 0)

  // Low evidence falls back to established primary niche
  const lowEv = computeTrendingNiche(
    [
      { id: 'n1', niche_title: 'Baker', is_primary: true, created_at: '2026-11-01T00:00:00Z' },
      { id: 'n2', niche_title: 'DJ', is_primary: false, created_at: '2026-12-10T00:00:00Z' },
    ],
    { previousPrimaryNicheId: 'n1', nowMs: now },
  )
  assert.equal(lowEv.trendingNiche.id, 'n1')
  assert.equal(lowEv.additionalCount, 1)

  // Newer niche with stronger rate & growth overtakes older primary niche
  const switched = computeTrendingNiche(
    [
      {
        id: 'n1',
        niche_title: 'Baker',
        is_primary: true,
        views_count: 30,
        discoveries_count: 5,
        profile_visits_count: 2,
        engagement_count: 2,
        curr_period_interest: 4,
        prev_period_interest: 4,
        created_at: '2026-11-24T00:00:00Z',
      },
      {
        id: 'n2',
        niche_title: 'Cinematographer',
        is_primary: false,
        views_count: 60,
        discoveries_count: 25,
        profile_visits_count: 15,
        engagement_count: 12,
        curr_period_interest: 30,
        prev_period_interest: 5,
        created_at: '2026-12-18T00:00:00Z',
      },
    ],
    { previousPrimaryNicheId: 'n1', nowMs: now },
  )
  assert.equal(switched.trendingNiche.id, 'n2')
  assert.equal(switched.trendingNiche.display_title, 'Talented Cinematographer')
  assert.equal(switched.additionalCount, 1)

  // Hysteresis prevents switching on a tiny lead (< 12%)
  const held = computeTrendingNiche(
    [
      {
        id: 'n1',
        niche_title: 'Baker',
        is_primary: true,
        views_count: 100,
        discoveries_count: 100,
        profile_visits_count: 100,
        engagement_count: 100,
        curr_period_interest: 10,
        prev_period_interest: 10,
        created_at: '2026-12-01T00:00:00Z',
      },
      {
        id: 'n2',
        niche_title: 'DJ',
        is_primary: false,
        views_count: 104,
        discoveries_count: 100,
        profile_visits_count: 100,
        engagement_count: 100,
        curr_period_interest: 10,
        prev_period_interest: 10,
        created_at: '2026-12-01T00:00:00Z',
      },
    ],
    { previousPrimaryNicheId: 'n1', nowMs: now },
  )
  assert.equal(held.trendingNiche.id, 'n1')
})

test('computeSubscriberCardRank is strictly independent from trending niche scores', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')
  const baseCard = {
    orbit_score: 50,
    paid_visibility: false,
    lga: 'Ikeja',
    country: 'Nigeria',
    rank_updated_at: '2026-12-01T00:00:00Z',
  }
  const rankA = computeSubscriberCardRank({ ...baseCard, trending_score: 0 }, { lga: 'Ikeja', country: 'Nigeria' }, undefined, now)
  const rankB = computeSubscriberCardRank({ ...baseCard, trending_score: 999 }, { lga: 'Ikeja', country: 'Nigeria' }, undefined, now)
  assert.equal(rankA, rankB)
})

test('collapseEngagementTypes keeps primary prominent and collapses extras', () => {
  const res = collapseEngagementTypes(['Exhibition / Showcase', 'Hiring / Booking', 'Sponsorship', 'Exhibition / Showcase'])
  assert.equal(res.primary, 'Exhibition / Showcase')
  assert.deepEqual(res.additional, ['Hiring / Booking', 'Sponsorship'])
  assert.equal(res.additionalCount, 2)
})

test('Home subscriber gallery PGlite integration: identities, covers, trending recalculation, filters', async () => {
  // Seed minimal users directly in PGlite (Guest, Client, Dual Talent+Client)
  const suffix = Date.now().toString(36)
  const mkUser = async (name, handle, role = 'talent') => {
    const { rows } = await query(
      `INSERT INTO users (full_name, username, email, password_hash, role, avatar_url)
       VALUES ($1, $2, $3, 'hash', $4, $5)
       RETURNING id, username`,
      [name, handle, `${handle}@example.com`, role, `https://example.com/${handle}.jpg`],
    )
    return rows[0]
  }

  const guest = await mkUser('Chidi Guest', `chidi_${suffix}`, 'talent')
  const viewer = await mkUser('Ada Viewer', `ada_${suffix}`, 'talent')
  const dual = await mkUser('Bisi Dual', `bisi_${suffix}`, 'talent')

  // Configure dual subscriber as both Client + Talent with 2 niches & distinct covers
  await toggleClientIdentity(dual.id, { enabled: true, client_display_name: 'Bisi Productions' })
  await saveHomeCardMedia(dual.id, {
    target: 'client',
    preferred_media_kind: 'cover_photo',
    cover_photo_url: 'https://example.com/bisi-client.jpg',
  })
  const afterFirst = await upsertSubscriberNiche(dual.id, {
    niche_title: 'Photographer',
    preferred_media_kind: 'cover_photo',
    cover_photo_url: 'https://example.com/photo-cover.jpg',
    engagement_types: ['Hiring / Booking', 'Exhibition / Showcase'],
    is_primary: true,
  })
  const photoNiche = afterFirst.niches.find((n) => n.niche_title === 'Photographer')
  const afterSecond = await upsertSubscriberNiche(dual.id, {
    niche_title: 'Filmmaker',
    preferred_media_kind: 'cover_video',
    cover_video_url: 'https://example.com/film-cover.mp4',
    engagement_types: ['Sponsorship'],
  })
  const filmNiche = afterSecond.niches.find((n) => n.niche_title === 'Filmmaker')
  assert.ok(photoNiche?.id && filmNiche?.id)

  // Self-event must be ignored
  const selfTrack = await trackNicheEvent(dual.id, { niche_id: filmNiche.id, event_type: 'view' })
  assert.equal(selfTrack.recorded, false)

  // External viewer boosts Filmmaker niche strongly
  for (let i = 0; i < 6; i++) {
    await trackNicheEvent(viewer.id, { niche_id: filmNiche.id, event_type: 'view' })
  }
  await trackNicheEvent(viewer.id, { niche_id: filmNiche.id, event_type: 'profile_visit' })
  await trackNicheEvent(viewer.id, { niche_id: filmNiche.id, event_type: 'engagement' })
  await recalculateTrendingNiches(dual.id)

  const galleryAll = await getHomeSubscriberGallery({ identity: 'all', search: suffix, limit: 24 })
  const dualTalent = galleryAll.cards.find((c) => c.card_id === `sub:${dual.id}:talent`)
  const dualClient = galleryAll.cards.find((c) => c.card_id === `sub:${dual.id}:client`)
  const guestCard = galleryAll.cards.find((c) => c.card_id === `sub:${guest.id}:guest`)

  assert.ok(dualTalent, 'Dual subscriber gets a Talent card')
  assert.ok(dualClient, 'Dual subscriber gets a separate Client card')
  assert.equal(dualTalent.profile_path, dualClient.profile_path, 'Both cards link to the same unified profile')
  assert.equal(dualTalent.trending_niche.display_title, 'Talented Filmmaker')
  assert.equal(dualTalent.additional_niches_count, 1)
  assert.equal(dualTalent.media.type, 'video', 'Trending niche cover video is displayed')
  assert.equal(dualClient.display_name, 'Bisi Productions')
  assert.equal(dualClient.media.url, 'https://example.com/bisi-client.jpg')
  assert.ok(guestCard, 'Subscriber without niches or client activity appears as Guest')
  assert.equal(guestCard.trending_niche, null)

  // Strictly NO engagement_type or engagement_types on any Home card
  for (const card of galleryAll.cards) {
    assert.equal('engagement_type' in card, false)
    assert.equal('engagement_types' in card, false)
  }

  // Identity filter synchronization
  const clientOnly = await getHomeSubscriberGallery({ identity: 'client', search: suffix })
  assert.ok(clientOnly.cards.length >= 1)
  assert.ok(clientOnly.cards.every((c) => c.identity === 'client'))

  const guestOnly = await getHomeSubscriberGallery({ identity: 'guest', search: suffix })
  assert.ok(guestOnly.cards.length >= 1)
  assert.ok(guestOnly.cards.every((c) => c.identity === 'guest'))

  const talentOnly = await getHomeSubscriberGallery({ identity: 'talent', search: suffix })
  assert.ok(talentOnly.cards.length >= 1)
  assert.ok(talentOnly.cards.every((c) => c.identity === 'talent'))

  // Public niches endpoint exposes all niches & engagement opportunities for profile/modal
  const pubNiches = await getPublicSubscriberNiches(dual.username)
  assert.equal(pubNiches.niches.length, 2)
  assert.equal(pubNiches.niches[0].display_title, 'Talented Filmmaker')
  assert.equal(pubNiches.niches[0].is_trending, true)
  assert.deepEqual(pubNiches.niches[0].engagement_types, ['Sponsorship'])
})
