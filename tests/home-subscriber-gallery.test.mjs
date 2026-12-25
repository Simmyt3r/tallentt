import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HOME_SUBSCRIBER_FILTERS,
  classifyParticipationIdentities,
  collapseEngagementTypes,
  computeSubscriberCardRank,
  computeTrendingNiche,
  normalizeSubscriberFilter,
  resolveCardMedia,
  selectTrendingEngagementType,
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

test('Home filter labels are plural subscriber types (Talents, Clients, Guests)', () => {
  assert.deepEqual(
    HOME_SUBSCRIBER_FILTERS.map((f) => f.label),
    ['All', 'Talents', 'Clients', 'Guests'],
  )
  assert.equal(normalizeSubscriberFilter('talents'), 'talent')
  assert.equal(normalizeSubscriberFilter('clients'), 'client')
  assert.equal(normalizeSubscriberFilter('guests'), 'guest')
  assert.equal(normalizeSubscriberFilter('talent'), 'talent')
  assert.equal(normalizeSubscriberFilter('invalid'), 'all')
})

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

test('selectTrendingEngagementType binds engagement type strictly to its niche', () => {
  assert.equal(selectTrendingEngagementType({ engagement_types: ['Sponsorship', 'Hiring / Booking'] }), 'Sponsorship')
  assert.equal(selectTrendingEngagementType({ engagement_types: [] }), null)
  assert.equal(selectTrendingEngagementType(null), null)
})

test('computeTrendingNiche handles single niche, weighted switch, hysteresis, and low-evidence fallback', () => {
  const now = Date.parse('2026-12-24T12:00:00Z')

  const single = computeTrendingNiche(
    [{ id: 'n1', niche_title: 'Tailor', created_at: '2026-12-01T00:00:00Z' }],
    { nowMs: now },
  )
  assert.equal(single.trendingNiche.display_title, 'Talented Tailor')
  assert.equal(single.additionalCount, 0)

  const lowEv = computeTrendingNiche(
    [
      { id: 'n1', niche_title: 'Baker', is_primary: true, created_at: '2026-11-01T00:00:00Z' },
      { id: 'n2', niche_title: 'DJ', is_primary: false, created_at: '2026-12-10T00:00:00Z' },
    ],
    { previousPrimaryNicheId: 'n1', nowMs: now },
  )
  assert.equal(lowEv.trendingNiche.id, 'n1')
  assert.equal(lowEv.additionalCount, 1)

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

test('computeSubscriberCardRank preserves existing formula and stays independent of trending niche score', () => {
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

test('Home Card PGlite integration: auto-generation, niche-bound trending engagement type, independent ranking, plural filters', async () => {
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
  const rivalClient = await mkUser('Kemi Client', `kemi_${suffix}`, 'client')

  // Give dual user a high-Orbit Talent Hat (150) and NO client Hat Orbit,
  // while rivalClient gets a Client Hat with Orbit 80 to prove independent Home Card ranking.
  await query(
    `INSERT INTO hats (user_id, username, role, hat_name, hat_title, category, active, orbit_score)
     VALUES ($1, $2, 'talent', 'Cinema Crew', 'Cinematographer', 'Film', TRUE, 150)`,
    [dual.id, dual.username],
  )
  await query(
    `INSERT INTO hats (user_id, username, role, hat_name, hat_title, category, active, orbit_score)
     VALUES ($1, $2, 'client', 'Event House', 'Event Producer', 'Events', TRUE, 80)`,
    [rivalClient.id, rivalClient.username],
  )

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

  // Boost Filmmaker niche so trending niche switches AND trending_engagement_type updates to Sponsorship
  for (let i = 0; i < 6; i++) {
    await trackNicheEvent(viewer.id, { niche_id: filmNiche.id, event_type: 'view' })
  }
  await trackNicheEvent(viewer.id, { niche_id: filmNiche.id, event_type: 'profile_visit' })
  await trackNicheEvent(viewer.id, { niche_id: filmNiche.id, event_type: 'engagement' })
  await recalculateTrendingNiches(dual.id)

  const galleryAll = await getHomeSubscriberGallery({ identity: 'all', search: suffix, limit: 24 })
  const list = galleryAll.homeCards
  const dualTalent = list.find((c) => c.card_id === `sub:${dual.id}:talent`)
  const dualClient = list.find((c) => c.card_id === `sub:${dual.id}:client`)
  const rivalClientCard = list.find((c) => c.card_id === `sub:${rivalClient.id}:client`)
  const guestCard = list.find((c) => c.card_id === `sub:${guest.id}:guest`)

  assert.ok(dualTalent, 'Dual subscriber gets a Talent Home Card')
  assert.ok(dualClient, 'Dual subscriber gets a separate Client Home Card')
  assert.equal(dualTalent.card_type, 'home_card')
  assert.equal(dualTalent.profile_path, dualClient.profile_path, 'Both Home Cards link to one unified profile')
  assert.equal(dualTalent.trending_niche.display_title, 'Talented Filmmaker')
  assert.equal(dualTalent.trending_engagement_type, 'Sponsorship', 'Trending engagement type matches trending niche')
  assert.equal(dualTalent.trending_niche.engagement_type, 'Sponsorship')
  assert.equal(dualTalent.additional_niches_count, 2, 'Includes legacy hat + Photographer niche behind +More')
  assert.equal(dualTalent.media.type, 'video', 'Trending niche cover video is displayed')
  assert.equal(dualClient.display_name, 'Bisi Productions')
  assert.equal(dualClient.trending_engagement_type, null, 'Client Home Card has no niche engagement type')
  assert.equal(dualClient.media.url, 'https://example.com/bisi-client.jpg')
  assert.ok(guestCard, 'Registered Guest automatically receives a Home Card')
  assert.equal(guestCard.trending_niche, null)
  assert.equal(guestCard.trending_engagement_type, null)

  // Independent ranking check:
  // dualTalent (orbit 150) > rivalClient (orbit 80) > dualClient (orbit 0 — must NOT inherit dualTalent's 150!)
  assert.equal(dualTalent.orbit_score, 150)
  assert.equal(dualClient.orbit_score, 0)
  assert.equal(rivalClientCard.orbit_score, 80)
  const idxDualTalent = list.findIndex((c) => c.card_id === dualTalent.card_id)
  const idxRivalClient = list.findIndex((c) => c.card_id === rivalClientCard.card_id)
  const idxDualClient = list.findIndex((c) => c.card_id === dualClient.card_id)
  assert.ok(idxDualTalent < idxRivalClient, 'Higher-performing Talent Home Card ranks above rival Client Home Card')
  assert.ok(idxRivalClient < idxDualClient, 'Rival Client Home Card ranks above dual user’s lower-performing Client Home Card')

  // Plural filter synchronization
  const clientOnly = await getHomeSubscriberGallery({ identity: 'clients', search: suffix })
  assert.ok(clientOnly.homeCards.length >= 2)
  assert.ok(clientOnly.homeCards.every((c) => c.identity === 'client'))

  const guestOnly = await getHomeSubscriberGallery({ identity: 'guests', search: suffix })
  assert.ok(guestOnly.homeCards.length >= 1)
  assert.ok(guestOnly.homeCards.every((c) => c.identity === 'guest'))

  const talentOnly = await getHomeSubscriberGallery({ identity: 'talents', search: suffix })
  assert.ok(talentOnly.homeCards.length >= 1)
  assert.ok(talentOnly.homeCards.every((c) => c.identity === 'talent'))

  // Public niches endpoint exposes all niches & engagement opportunities for profile/modal
  const pubNiches = await getPublicSubscriberNiches(dual.username)
  assert.ok(pubNiches.niches.length >= 2)
  assert.equal(pubNiches.niches[0].display_title, 'Talented Filmmaker')
  assert.equal(pubNiches.niches[0].is_trending, true)
  assert.deepEqual(pubNiches.niches[0].engagement_types, ['Sponsorship'])
})
