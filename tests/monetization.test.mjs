import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {
  computeCommissionSplit,
  distributeCreatorPool,
  validateCollaboratorSplits,
  sanitizeDiscoverySurfaces,
  commissionLabel,
} from '../shared/monetization.js'

// ---------- Unit tests for shared monetization rules ----------

test('shared monetization: commission split defaults to 90% creator / 10% ChombuTar', () => {
  const split = computeCommissionSplit(10000, 1000)
  assert.equal(split.platformFee, 1000)
  assert.equal(split.creatorPool, 9000)
  assert.equal(commissionLabel(1000), '90% creator / 10% ChombuTar')
})

test('shared monetization: distributeCreatorPool assigns exact remainder to lead', () => {
  const allocs = distributeCreatorPool(1000, [
    { user_id: 'lead', is_lead: true, share_bps: 3334 },
    { user_id: 'c1', is_lead: false, share_bps: 3333 },
    { user_id: 'c2', is_lead: false, share_bps: 3333 },
  ])
  const sum = allocs.reduce((acc, a) => acc + a.amount, 0)
  assert.equal(sum, 1000)
})

test('shared monetization: validateCollaboratorSplits enforces exact 100% total', () => {
  const bad = validateCollaboratorSplits([
    { is_lead: true, username: 'lead', share_percent: 60 },
    { is_lead: false, username: 'alice', share_percent: 30 },
  ])
  assert.equal(bad.ok, false)

  const ok = validateCollaboratorSplits([
    { is_lead: true, username: 'lead', share_percent: 60 },
    { is_lead: false, username: '@alice', share_percent: 40 },
  ])
  assert.equal(ok.ok, true)
  assert.equal(ok.normalized[1].username, 'alice')
})

test('shared monetization: sanitizeDiscoverySurfaces strictly strips Bentofield', () => {
  assert.deepEqual(sanitizeDiscoverySurfaces(['bento', 'showroom', 'vibes']), ['showroom', 'vibes'])
  assert.deepEqual(sanitizeDiscoverySurfaces(['bento']), ['showroom'])
})

// ---------- Full end-to-end integration test against real schema (PGlite) ----------

test('monetization backend: full lifecycle, gating, privacy, wallet splits, refunds, copyright', async () => {
  const { query, getPool } = await import('../api/_lib/db.js')
  const mon = await import('../api/_lib/monetization.js')
  const { creditWallet, getWalletBalance } = await import('../api/_lib/wallet.js')

  await mon.ensureMonetizationTables()

  const suffix = crypto.randomBytes(4).toString('hex')
  const createdUserIds = []
  const createdProductIds = []

  try {
    async function makeUser(roleLabel, isAdmin = false) {
      const uname = `mon_${roleLabel}_${suffix}`
      const { rows } = await query(
        `INSERT INTO users (full_name, username, email, password_hash, role, is_admin)
         VALUES ($1, $2, $3, 'test_hash', 'talent', $4)
         RETURNING id, username`,
        [`Test ${roleLabel}`, uname, `${uname}@example.test`, isAdmin],
      )
      createdUserIds.push(rows[0].id)
      return rows[0]
    }

    const lead = await makeUser('lead')
    const collab = await makeUser('collab')
    const buyer = await makeUser('buyer')
    const outsider = await makeUser('outsider')
    const admin = await makeUser('admin', true)

    // Seed buyer wallet with ₦100,000
    const pool = await getPool()
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await creditWallet(client, { userId: buyer.id, amount: 100000, type: 'topup', reference: `seed_${suffix}` })
      await client.query('COMMIT')
    } finally {
      client.release()
    }

    // 1. Ownership attestation required
    await assert.rejects(
      () =>
        mon.createProduct(lead.id, {
          title: 'Unattested Movie',
          category_slug: 'film',
          product_type: 'standalone',
          preview_url: 'https://cdn.example.com/preview.mp4',
          full_media_url: 'https://cdn.example.com/full.mp4',
          price_video_ngn: 5000,
          owns_rights: false,
          not_production_company: true,
        }),
      /original creator/i,
    )

    // 2. Collaborative product stays awaiting_collaborators & cannot publish until confirmed
    const { product: collabMovie } = await mon.createProduct(lead.id, {
      title: `Lagos Nights ${suffix}`,
      category_slug: 'film',
      product_type: 'standalone',
      preview_url: 'https://cdn.example.com/preview-collab.mp4',
      full_media_url: 'https://cdn.example.com/full-collab.mp4',
      price_video_ngn: 10000,
      discovery_surfaces: ['bento', 'showroom', 'vibes'],
      owns_rights: true,
      not_production_company: true,
      publish: true,
      collaborators: [
        { is_lead: true, username: lead.username, share_percent: 60 },
        { is_lead: false, username: collab.username, share_percent: 40 },
      ],
    })
    createdProductIds.push(collabMovie.id)
    assert.equal(collabMovie.status, 'awaiting_collaborators')
    assert.deepEqual(collabMovie.discovery_surfaces, ['showroom', 'vibes'])

    await assert.rejects(
      () => mon.toggleProductPublish(lead.id, collabMovie.id, true),
      /collaborators must confirm/i,
    )

    // Not visible in Showroom before confirmation
    const beforeShowroom = await mon.listDiscoveryProducts({ surface: 'showroom', search: suffix })
    assert.equal(beforeShowroom.some((p) => p.id === collabMovie.id), false)

    // Collaborator confirms -> auto-publishes
    const { rows: collabRows } = await query(
      `SELECT id FROM monetization_collaborators WHERE product_id = $1 AND user_id = $2`,
      [collabMovie.id, collab.id],
    )
    const resp = await mon.respondToCollaboration(collab.id, { collaborator_id: collabRows[0].id, decision: 'confirmed' })
    assert.equal(resp.product_status, 'published')

    // 3. Discovery rules: Bentofield strictly empty; Showroom & Vibes omit full_media_url and view counts
    const bentoList = await mon.listDiscoveryProducts({ surface: 'bento', search: suffix })
    assert.deepEqual(bentoList, [])

    const showroomList = await mon.listDiscoveryProducts({ surface: 'showroom', search: suffix })
    const found = showroomList.find((p) => p.id === collabMovie.id)
    assert.ok(found, 'Published movie should appear in Showroom')
    assert.equal('full_media_url' in found, false)
    assert.equal('view_count' in found, false)
    assert.equal('views' in found, false)
    assert.equal('total_views' in found, false)

    const { product: publicDetail } = await mon.getPublicProductDetail(collabMovie.id, outsider.id)
    assert.equal('full_media_url' in publicDetail, false)
    assert.equal('view_count' in publicDetail, false)

    // Unauthorized playback blocked (403)
    await assert.rejects(() => mon.getPlaybackAccess(outsider.id, collabMovie.id), { status: 403 })

    // 4. Snapshot escrows & gig_fee_events counts before purchase
    const escrowBefore = (await query(`SELECT COUNT(*)::int AS n FROM escrows`)).rows[0].n
    const feeBefore = (await query(`SELECT COUNT(*)::int AS n FROM gig_fee_events`)).rows[0].n

    // Purchase via wallet with idempotency key
    const idemKey = `idem_${crypto.randomUUID()}`
    const buy1 = await mon.purchaseProductAccess(buyer.id, {
      product_id: collabMovie.id,
      access_model: 'video',
      idempotency_key: idemKey,
    })
    assert.equal(buy1.unlocked, true)
    assert.equal(buy1.purchase.gross_amount_ngn, 10000)
    assert.equal(buy1.purchase.commission_bps, 1000)
    assert.equal(buy1.purchase.platform_fee_ngn, 1000)
    assert.equal(buy1.purchase.creator_pool_ngn, 9000)

    // Retry same idempotency key -> no double debit
    const buyDup = await mon.purchaseProductAccess(buyer.id, {
      product_id: collabMovie.id,
      access_model: 'video',
      idempotency_key: idemKey,
    })
    assert.equal(buyDup.duplicate_prevented, true)

    // Repeat purchase with new key -> blocked as already unlocked
    await assert.rejects(
      () =>
        mon.purchaseProductAccess(buyer.id, {
          product_id: collabMovie.id,
          access_model: 'video',
          idempotency_key: `idem_${crypto.randomUUID()}`,
        }),
      { status: 409 },
    )

    // Verify exact wallet balances (90% of 10,000 = 9,000 split 60/40 -> 5,400 lead, 3,600 collab)
    assert.equal(await getWalletBalance(buyer.id), 90000)
    assert.equal(await getWalletBalance(lead.id), 5400)
    assert.equal(await getWalletBalance(collab.id), 3600)

    // Verify engagement escrows / fee events are strictly untouched
    const escrowAfter = (await query(`SELECT COUNT(*)::int AS n FROM escrows`)).rows[0].n
    const feeAfter = (await query(`SELECT COUNT(*)::int AS n FROM gig_fee_events`)).rows[0].n
    assert.equal(escrowAfter, escrowBefore)
    assert.equal(feeAfter, feeBefore)

    // Buyer can now obtain signed playback access
    const pb = await mon.getPlaybackAccess(buyer.id, collabMovie.id)
    assert.equal(pb.authorized, true)
    assert.equal(pb.stream_url, 'https://cdn.example.com/full-collab.mp4')
    assert.ok(pb.playback_token)

    // 5. Admin config update is non-retroactive
    await mon.adminUpdateCategoryConfig(admin.id, {
      category_slug: 'film',
      commission_bps: 2000,
      min_price_ngn: 100,
      max_price_ngn: 50000000,
      enabled: true,
    })
    const { rows: histRows } = await query(`SELECT commission_bps FROM monetization_purchases WHERE id = $1`, [buy1.purchase.id])
    assert.equal(histRows[0].commission_bps, 1000, 'Historical purchase must retain original 10% commission snapshot')

    // Restore film category config to default 10%
    await mon.adminUpdateCategoryConfig(admin.id, {
      category_slug: 'film',
      commission_bps: 1000,
      min_price_ngn: 100,
      max_price_ngn: 50000000,
      enabled: true,
    })

    // 6. Copyright report freezes payouts -> future sale held -> dismissing report releases held payout
    const { report } = await mon.submitCopyrightReport(outsider.id, {
      product_id: collabMovie.id,
      reason_key: 'copyright',
      statement: 'Verification claim test describing ownership concern.',
      evidence_urls: ['https://evidence.example.com/proof'],
    })
    const leadBeforeFrozenSale = await getWalletBalance(lead.id)
    const c2 = await pool.connect()
    try {
      await c2.query('BEGIN')
      await creditWallet(c2, { userId: admin.id, amount: 20000, type: 'topup', reference: `seed_adm_${suffix}` })
      await c2.query('COMMIT')
    } finally {
      c2.release()
    }
    const frozenSale = await mon.purchaseProductAccess(admin.id, {
      product_id: collabMovie.id,
      access_model: 'video',
      idempotency_key: `idem_${crypto.randomUUID()}`,
    })
    assert.equal(frozenSale.frozen, true)
    assert.equal(await getWalletBalance(lead.id), leadBeforeFrozenSale, 'Frozen sale must hold creator payout')

    await mon.adminReviewCopyrightReport(admin.id, {
      report_id: report.id,
      decision: 'dismissed',
      resolution_note: 'Ownership verified',
    })
    assert.equal(await getWalletBalance(lead.id), leadBeforeFrozenSale + 5400, 'Dismissing report must release held payouts')

    // 7. Series subscription pass (quarterly) + pool allocation
    const { product: series } = await mon.createProduct(lead.id, {
      title: `Drama Series ${suffix}`,
      category_slug: 'drama_series',
      product_type: 'series',
      preview_url: 'https://cdn.example.com/series-trailer.mp4',
      price_sub_quarterly_ngn: 12000,
      owns_rights: true,
      not_production_company: true,
      publish: true,
    })
    createdProductIds.push(series.id)

    const subBuy = await mon.purchaseProductAccess(buyer.id, {
      product_id: series.id,
      access_model: 'series_subscription',
      subscription_period: 'quarterly',
      idempotency_key: `idem_${crypto.randomUUID()}`,
    })
    assert.equal(subBuy.purchase.revenue_class, 'series_subscription')

    const allocResult = await mon.allocateSubscriptionPool(admin.id, series.id)
    assert.equal(allocResult.pools_allocated, 1)
    assert.equal(allocResult.distributed_ngn, 10800)

    // 8. Admin refund returns funds to buyer and revokes entitlement
    const buyerBeforeRefund = await getWalletBalance(buyer.id)
    await mon.adminRefundPurchase(admin.id, {
      purchase_id: buy1.purchase.id,
      reason: 'Customer support refund test',
    })
    assert.equal(await getWalletBalance(buyer.id), buyerBeforeRefund + 10000)
    await assert.rejects(() => mon.getPlaybackAccess(buyer.id, collabMovie.id), { status: 403 })
  } finally {
    if (createdProductIds.length) {
      await query(`DELETE FROM monetization_audit_log WHERE product_id = ANY($1::uuid[])`, [createdProductIds]).catch(() => {})
      await query(`DELETE FROM monetization_ledger WHERE product_id = ANY($1::uuid[])`, [createdProductIds]).catch(() => {})
      await query(`DELETE FROM monetization_purchases WHERE product_id = ANY($1::uuid[])`, [createdProductIds]).catch(() => {})
      await query(`DELETE FROM monetization_products WHERE id = ANY($1::uuid[])`, [createdProductIds]).catch(() => {})
    }
    if (createdUserIds.length) {
      await query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]).catch(() => {})
    }
  }
})
