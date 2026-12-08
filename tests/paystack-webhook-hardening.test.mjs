import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import { testDatabase } from './database.mjs'

const clientId = randomUUID()
const talentId = randomUUID()
const hatId = randomUUID()
const webhookSecret = 'whsec_task21_test_only_not_real'
const legacySecret = 'sk_test_task21_legacy'

const oldFetch = global.fetch
const oldSecret = process.env.PAYSTACK_SECRET_KEY
const oldWebhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET
const oldJwt = process.env.JWT_SECRET

let db, pool, escrowsHandler, signSession, walletLib, financeIntegrity, paystackReview, verifySigned

function signPayload(raw, { modern = true } = {}) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw)
  if (modern) {
    const t = Math.floor(Date.now() / 1000)
    const hmac = createHmac('sha512', webhookSecret).update(`${t}.`).update(buf).digest('hex')
    return { 'paystack-signature': `t=${t},v1=whk_live:${hmac}` }
  }
  const hmac = createHmac('sha512', legacySecret).update(buf).digest('hex')
  return { 'x-paystack-signature': hmac }
}

async function postWebhook(payload, sigConfig = {}, headerOverrides = null) {
  const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload))
  const req = Readable.from([raw])
  Object.assign(req, {
    method: 'POST',
    url: '/api/escrows',
    headers: {
      host: 'localhost',
      ...(headerOverrides || signPayload(raw, sigConfig)),
    },
  })
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v
    },
    end(val) {
      this.body = val ? JSON.parse(val) : null
    },
  }
  await escrowsHandler(req, res)
  return { status: res.statusCode, body: res.body, headers: res.headers }
}

async function postAuthed(userId, body) {
  const raw = Buffer.from(JSON.stringify(body))
  const req = Readable.from([raw])
  Object.assign(req, {
    method: 'POST',
    url: '/api/escrows',
    headers: {
      host: 'localhost',
      'content-type': 'application/json',
      cookie: `cw_session=${signSession({ sub: userId })}`,
    },
  })
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v
    },
    end(val) {
      this.body = val ? JSON.parse(val) : null
    },
  }
  await escrowsHandler(req, res)
  return { status: res.statusCode, body: res.body, headers: res.headers }
}

const getBalance = async (uid) =>
  Number((await pool.query('SELECT balance FROM wallets WHERE user_id = $1', [uid])).rows[0]?.balance ?? 0)

before(async () => {
  process.env.PAYSTACK_SECRET_KEY = legacySecret
  process.env.PAYSTACK_WEBHOOK_SECRET = webhookSecret
  process.env.JWT_SECRET = 'task21-webhook-jwt-secret'

  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-monetization-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-deal-read-status-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-paystack-webhooks-2026-12.sql', import.meta.url), 'utf8'))

  await pool.query(
    `INSERT INTO users(id, username, full_name, email, password_hash, role, paystack_recipient_code)
     VALUES ($1, 'wh_client', 'WH Client', 'wh_client@example.test', 'hash', 'client', NULL),
            ($2, 'wh_talent', 'WH Talent', 'wh_talent@example.test', 'hash', 'talent', 'RCP_wh_talent_1')`,
    [clientId, talentId],
  )
  await pool.query(`INSERT INTO wallets(user_id, balance) VALUES ($1, 0), ($2, 0)`, [clientId, talentId])
  await pool.query(
    `INSERT INTO hats(id, user_id, hat_title, hat_name, username, category, role, price_type, rate, currency, active)
     VALUES ($1, $2, 'Sound Engineer', 'Sound Engineer', 'wh_talent', 'Music & Audio', 'talent', 'fixed', 5000, 'NGN', true)`,
    [hatId, talentId],
  )

  escrowsHandler = (await import('../api/escrows/index.js')).default
  signSession = (await import('../api/_lib/auth.js')).signSession
  walletLib = await import('../api/_lib/wallet.js')
  const seedClient = await pool.connect()
  try {
    await seedClient.query('BEGIN')
    await walletLib.creditWallet(seedClient, {
      userId: talentId,
      amount: 10000,
      type: 'topup',
      reference: `seed_talent_${randomUUID()}`,
    })
    await seedClient.query('COMMIT')
  } finally {
    seedClient.release()
  }
  financeIntegrity = await import('../api/_lib/financeIntegrity.js')
  paystackReview = (await import('../api/_lib/financePaystackReview.js')).financePaystackReferenceReview
  verifySigned = (await import('../api/_lib/paystack.js')).verifyPaystackSignedWebhook
})

after(async () => {
  global.fetch = oldFetch
  if (oldSecret === undefined) delete process.env.PAYSTACK_SECRET_KEY
  else process.env.PAYSTACK_SECRET_KEY = oldSecret
  if (oldWebhookSecret === undefined) delete process.env.PAYSTACK_WEBHOOK_SECRET
  else process.env.PAYSTACK_WEBHOOK_SECRET = oldWebhookSecret
  if (oldJwt === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = oldJwt
  delete global.__tworldPool
  await db?.close()
})

test('missing PAYSTACK_SECRET_KEY fails signature check closed with 401 instead of 500', async () => {
  const saved = process.env.PAYSTACK_SECRET_KEY
  delete process.env.PAYSTACK_SECRET_KEY
  try {
    assert.equal(verifySigned(Buffer.from('{}'), { legacySignature: 'abc123' }), false)
    const res = await postWebhook({ event: 'charge.success', data: { reference: 'ref_missing_secret' } }, {}, { 'x-paystack-signature': 'deadbeef' })
    assert.equal(res.status, 401)
  } finally {
    process.env.PAYSTACK_SECRET_KEY = saved
  }
})

test('durable webhook deduplication suppresses duplicate deliveries without redundant provider calls or double credits', async () => {
  const ref = 'PSK_DEDUP_' + randomUUID()
  let verifyCalls = 0
  global.fetch = async (url) => {
    verifyCalls++
    assert.match(String(url), new RegExp(`/transaction/verify/${ref}$`))
    return {
      ok: true,
      json: async () => ({
        status: true,
        data: {
          reference: ref,
          status: 'success',
          currency: 'NGN',
          amount: 250000,
          metadata: { wallet_topup: true, user_id: clientId, intended_amount: 2500 },
        },
      }),
    }
  }

  const event = { id: 'evt_1', event: 'charge.success', data: { reference: ref, metadata: { wallet_topup: true, user_id: clientId } } }
  const first = await postWebhook(event)
  assert.equal(first.status, 200)
  assert.equal(first.body.processed, true)
  assert.equal(verifyCalls, 1)
  assert.equal(await getBalance(clientId), 2500)

  const second = await postWebhook(event)
  assert.equal(second.status, 200)
  assert.equal(second.body.processed, true)
  assert.equal(second.body.duplicate, true)
  // Duplicate short-circuits via paystack_webhook_events without re-querying Paystack API
  assert.equal(verifyCalls, 1)
  assert.equal(await getBalance(clientId), 2500)

  const { rows: wh } = await pool.query(
    `SELECT status, attempts, wallet_transaction_id FROM paystack_webhook_events WHERE reference = $1`,
    [ref],
  )
  assert.equal(wh[0].status, 'processed')
  assert.equal(wh[0].attempts, 2)
  assert.ok(wh[0].wallet_transaction_id)

  // Admin Paystack reference review includes durable webhook deliveries and stays read-only
  const review = await paystackReview(ref, {
    q: (sql, params) => pool.query(sql, params),
    verify: async () => ({
      reference: ref,
      status: 'success',
      currency: 'NGN',
      amount: 250000,
      metadata: { wallet_topup: true, user_id: clientId, intended_amount: 2500 },
    }),
  })
  assert.equal(review.assessment.matched, true)
  assert.equal(review.webhook_events.length, 1)
  assert.equal(review.webhook_events[0].attempts, 2)
})

test('failed transient delivery retries from failed -> processed cleanly', async () => {
  const ref = 'PSK_RETRY_REC_' + randomUUID()
  const event = { event: 'charge.success', data: { reference: ref, metadata: { wallet_topup: true, user_id: clientId } } }

  global.fetch = async () => {
    throw new Error('Transient network reset')
  }
  const failRes = await postWebhook(event)
  assert.equal(failRes.status, 503)
  assert.equal(failRes.headers['retry-after'], '60')
  const { rows: failedAudit } = await pool.query(`SELECT status, attempts FROM paystack_webhook_events WHERE reference = $1`, [ref])
  assert.equal(failedAudit[0].status, 'failed')
  assert.equal(failedAudit[0].attempts, 1)

  const before = await getBalance(clientId)
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      status: true,
      data: {
        reference: ref,
        status: 'success',
        currency: 'NGN',
        amount: 150000,
        metadata: { wallet_topup: true, user_id: clientId, intended_amount: 1500 },
      },
    }),
  })
  const okRes = await postWebhook(event)
  assert.equal(okRes.status, 200)
  assert.equal(okRes.body.processed, true)
  assert.equal(await getBalance(clientId), before + 1500)

  const { rows: okAudit } = await pool.query(`SELECT status, attempts FROM paystack_webhook_events WHERE reference = $1`, [ref])
  assert.equal(okAudit[0].status, 'processed')
  assert.equal(okAudit[0].attempts, 2)
})

test('legacy escrow checkout webhook credits wallet and secures booking once with full audit link', async () => {
  const escrowId = randomUUID()
  const ref = 'booking_legacy_' + randomUUID()
  await pool.query(
    `INSERT INTO escrows(id, hat_id, client_id, talent_id, amount, status, contacts_unlocked, agreed_at, checkout_reference, currency)
     VALUES ($1, $2, $3, $4, 5000, 'not_funded', true, NOW(), $5, 'NGN')`,
    [escrowId, hatId, clientId, talentId, ref],
  )

  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      status: true,
      data: { reference: ref, status: 'success', currency: 'NGN', amount: 500000, metadata: { escrow_id: escrowId } },
    }),
  })

  const beforeBal = await getBalance(clientId)
  const first = await postWebhook({ event: 'charge.success', data: { reference: ref, metadata: { escrow_id: escrowId } } })
  assert.equal(first.status, 200)
  assert.equal(first.body.processed, true)

  const { rows: escRows } = await pool.query(`SELECT status, payment_reference FROM escrows WHERE id = $1`, [escrowId])
  assert.equal(escRows[0].status, 'secured')
  assert.equal(escRows[0].payment_reference, ref)
  assert.equal(await getBalance(clientId), beforeBal) // +5000 topup - 5000 escrow_fund

  const { rows: wh } = await pool.query(
    `SELECT status, escrow_id, wallet_transaction_id FROM paystack_webhook_events WHERE reference = $1`,
    [ref],
  )
  assert.equal(wh[0].status, 'processed')
  assert.equal(wh[0].escrow_id, escrowId)
  assert.ok(wh[0].wallet_transaction_id)

  const replay = await postWebhook({ event: 'charge.success', data: { reference: ref, metadata: { escrow_id: escrowId } } })
  assert.equal(replay.status, 200)
  assert.equal(replay.body.duplicate, true)
})

test('transfer.success finalizes pending withdrawal idempotently and rejects mismatch/overturning failed refunds', async () => {
  const token = randomUUID()
  const prep = await walletLib.prepareWalletWithdrawal(talentId, { amount: 2000, clientToken: token })
  assert.equal(prep.payoutStatus, 'pending')
  assert.equal(await getBalance(talentId), 8000)

  // Provider still reports pending -> 503 retryable
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ status: true, data: { reference: prep.reference, status: 'pending', currency: 'NGN', amount: 200000 } }),
  })
  const pendingRes = await postWebhook({ event: 'transfer.success', data: { reference: prep.reference } })
  assert.equal(pendingRes.status, 503)

  // Provider confirms success -> withdrawal transitions pending -> success
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ status: true, data: { reference: prep.reference, status: 'success', currency: 'NGN', amount: 200000 } }),
  })
  const okRes = await postWebhook({ event: 'transfer.success', data: { reference: prep.reference } })
  assert.equal(okRes.status, 200)
  assert.equal(okRes.body.processed, true)
  const { rows: wtRows } = await pool.query(`SELECT status FROM wallet_transactions WHERE reference = $1`, [prep.reference])
  assert.equal(wtRows[0].status, 'success')

  // Duplicate delivery does not mutate
  const dupRes = await postWebhook({ event: 'transfer.success', data: { reference: prep.reference } })
  assert.equal(dupRes.status, 200)
  assert.equal(dupRes.body.duplicate, true)
  assert.equal(await getBalance(talentId), 8000)

  // transfer.failed on already-succeeded withdrawal is rejected without refund
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ status: true, data: { reference: prep.reference, status: 'failed', currency: 'NGN', amount: 200000 } }),
  })
  const badFail = await postWebhook({ event: 'transfer.failed', data: { reference: prep.reference } })
  assert.equal(badFail.status, 200)
  assert.equal(badFail.body.processed, false)
  assert.equal(await getBalance(talentId), 8000)

  // transfer.reversed on succeeded withdrawal validly refunds once and stays balanced
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ status: true, data: { reference: prep.reference, status: 'reversed', currency: 'NGN', amount: 200000 } }),
  })
  const revRes = await postWebhook({ event: 'transfer.reversed', data: { reference: prep.reference } })
  assert.equal(revRes.status, 200)
  assert.equal(revRes.body.processed, true)
  assert.equal(await getBalance(talentId), 10000)

  // Duplicate transfer.reversed does NOT double-refund!
  const dupRev = await postWebhook({ event: 'transfer.reversed', data: { reference: prep.reference } })
  assert.equal(dupRev.status, 200)
  assert.equal(dupRev.body.duplicate, true)
  assert.equal(await getBalance(talentId), 10000)
})

test('transfer.failed webhook refunds pending withdrawal atomically once', async () => {
  const prep = await walletLib.prepareWalletWithdrawal(talentId, { amount: 1500, clientToken: randomUUID() })
  assert.equal(await getBalance(talentId), 8500)

  global.fetch = async () => ({
    ok: true,
    json: async () => ({ status: true, data: { reference: prep.reference, status: 'failed', currency: 'NGN', amount: 150000 } }),
  })
  const failWh = await postWebhook({ event: 'transfer.failed', data: { reference: prep.reference } })
  assert.equal(failWh.status, 200)
  assert.equal(failWh.body.processed, true)
  assert.equal(await getBalance(talentId), 10000)

  const dupFailWh = await postWebhook({ event: 'transfer.failed', data: { reference: prep.reference } })
  assert.equal(dupFailWh.status, 200)
  assert.equal(dupFailWh.body.duplicate, true)
  assert.equal(await getBalance(talentId), 10000)
})

test('ambiguous timeout on initiateTransfer verifies transfer state before refunding or completing', async () => {
  const clientToken = randomUUID()
  global.fetch = async (url) => {
    const target = String(url)
    if (target.endsWith('/transfer')) {
      throw new Error('Socket hangup mid-transfer')
    }
    if (target.includes('/transfer/verify/')) {
      return {
        ok: true,
        json: async () => ({
          status: true,
          data: { reference: `withdrawal:${talentId}:${clientToken}`, status: 'pending', currency: 'NGN', amount: 100000 },
        }),
      }
    }
    throw new Error(`Unexpected fetch URL: ${target}`)
  }

  const res = await postAuthed(talentId, { action: 'withdraw', amount: 1000, client_token: clientToken })
  assert.equal(res.status, 200)
  assert.equal(res.body.payoutStatus, 'pending')
  // Wallet remains debited (NOT prematurely refunded while Paystack holds pending transfer)
  assert.equal(await getBalance(talentId), 9000)
})

test('full ledger reconciliation verifies Paystack webhook postings against wallet journal', async () => {
  const report = await financeIntegrity.reconcileFullLedger()
  assert.equal(report.ok, true, JSON.stringify(report.findings))
  assert.equal(report.checks.paystack_webhooks.installed, true)
  assert.equal(report.checks.paystack_webhooks.discrepancies, 0)
  // At least the earlier rejected transfer.failed contradiction should appear in unresolved_failures
  assert.ok(report.checks.paystack_webhooks.unresolved_failures >= 1)
})
