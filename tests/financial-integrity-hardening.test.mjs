import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const adminId = randomUUID()
const userA = randomUUID()
const userB = randomUUID()

let db, pool, wallet, financeIntegrity, transfers, adminHandler, signSession

async function adminReq(userId, method = 'GET', url = '/api/admin?action=finance_reconciliation', body = null) {
  const req = {
    method,
    url,
    body: body ?? undefined,
    headers: {
      host: 'localhost',
      cookie: userId ? `cw_session=${signSession({ sub: userId })}` : '',
      'content-type': 'application/json',
    },
  }
  const res = {
    statusCode: 200,
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v
    },
    end(txt) {
      this.body = txt ? JSON.parse(txt) : null
    },
  }
  await adminHandler(req, res)
  return res
}

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool
  process.env.JWT_SECRET = 'fin-integrity-hardening-secret'

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-wallet-peer-transfers-2026-11.sql', import.meta.url), 'utf8'))

  for (const [id, username, role, isAdmin, rc] of [
    [adminId, 'fi_admin', 'dual', true, null],
    [userA, 'fi_usera', 'dual', false, 'RCP_test_user_a'],
    [userB, 'fi_userb', 'dual', false, null],
  ]) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin, paystack_recipient_code)
       VALUES($1, $2, $2, $3, 'hash', $4, $5, $6)`,
      [id, username, `${username}@example.test`, role, isAdmin, rc],
    )
  }

  wallet = await import('../api/_lib/wallet.js')
  financeIntegrity = await import('../api/_lib/financeIntegrity.js')
  transfers = await import('../api/_lib/walletPeerTransfers.js')
  adminHandler = (await import('../api/admin/index.js')).default
  signSession = (await import('../api/_lib/auth.js')).signSession
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('full ledger reconciliation confirms balanced wallets and peer transfers without modifying balances', async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await wallet.creditWallet(client, { userId: userA, amount: 15000, type: 'topup', reference: `topup_${randomUUID()}` })
    await client.query('COMMIT')
  } finally {
    client.release()
  }

  await transfers.transferWalletBalance(userA, {
    recipient_username: 'fi_userb',
    amount: 4000,
    client_token: randomUUID(),
  })

  const beforeWallets = (await pool.query('SELECT user_id, balance FROM wallets ORDER BY user_id')).rows
  const report = await financeIntegrity.reconcileFullLedger()
  assert.equal(report.ok, true)
  assert.equal(report.total_discrepancies, 0)
  assert.equal(report.checks.wallets.discrepancies, 0)
  assert.equal(report.checks.peer_transfers.discrepancies, 0)
  assert.deepEqual((await pool.query('SELECT user_id, balance FROM wallets ORDER BY user_id')).rows, beforeWallets)
})

test('payout idempotency, failed withdrawal refund guard, and admin authorization checks', async () => {
  // Missing bank recipient fails closed for userB
  await assert.rejects(
    () => wallet.prepareWalletWithdrawal(userB, { amount: 1000, clientToken: randomUUID() }),
    (err) => err.status === 409 && /bank account/i.test(err.message),
  )

  // Float amount rejected
  await assert.rejects(
    () => wallet.prepareWalletWithdrawal(userA, { amount: 500.5, clientToken: randomUUID() }),
    (err) => err.status === 400,
  )

  const token = randomUUID()
  const first = await wallet.prepareWalletWithdrawal(userA, { amount: 3000, clientToken: token })
  assert.equal(first.alreadyProcessed, false)
  assert.equal(first.balance, 8000)

  // Retry with same clientToken is idempotent (no second debit)
  const retry = await wallet.prepareWalletWithdrawal(userA, { amount: 3000, clientToken: token })
  assert.equal(retry.alreadyProcessed, true)
  assert.equal(retry.balance, 8000)

  // Reusing same clientToken with different amount is rejected (409)
  await assert.rejects(
    () => wallet.prepareWalletWithdrawal(userA, { amount: 2000, clientToken: token }),
    (err) => err.status === 409,
  )

  // Refund failed withdrawal works once and is idempotent on repeat
  assert.equal(await wallet.refundFailedWalletWithdrawal(userA, first.reference, 3000), true)
  assert.equal(await wallet.refundFailedWalletWithdrawal(userA, first.reference, 3000), true)
  assert.equal(await wallet.getWalletBalance(userA), 11000)

  // Authorization checks on admin finance_reconciliation endpoint
  assert.equal((await adminReq(null)).statusCode, 401)
  assert.equal((await adminReq(userA)).statusCode, 403)
  const adminRes = await adminReq(adminId)
  assert.equal(adminRes.statusCode, 200)
  assert.equal(adminRes.body.ok, true)

  // Admin cannot flip an already-refunded failed withdrawal back to success
  const { rows: wtRows } = await pool.query('SELECT id FROM wallet_transactions WHERE reference = $1', [first.reference])
  const flipRes = await adminReq(adminId, 'POST', '/api/admin', {
    action: 'set_withdrawal_status',
    transactionId: wtRows[0].id,
    status: 'success',
  })
  assert.equal(flipRes.statusCode, 409)
})

test('transaction rollback and concurrency/amount protection prevent partial writes or negative balances', async () => {
  const beforeBal = await wallet.getWalletBalance(userA)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await wallet.debitWallet(client, { userId: userA, amount: 1000, type: 'escrow_fund', reference: 'rollback_test_1' })
    // Invalid amount triggers error -> full transaction must roll back
    await assert.rejects(
      () => wallet.creditWallet(client, { userId: userB, amount: -50, type: 'topup', reference: 'rollback_bad' }),
      (err) => err.status === 400,
    )
    await client.query('ROLLBACK')
  } finally {
    client.release()
  }

  assert.equal(await wallet.getWalletBalance(userA), beforeBal)
  const { rows: leaked } = await pool.query("SELECT 1 FROM wallet_transactions WHERE reference = 'rollback_test_1'")
  assert.equal(leaked.length, 0)

  // Insufficient balance debit fails cleanly with 402
  const client2 = await pool.connect()
  try {
    await client2.query('BEGIN')
    await assert.rejects(
      () => wallet.debitWallet(client2, { userId: userA, amount: beforeBal + 1, type: 'withdrawal', reference: 'overdraw_1' }),
      (err) => err.status === 402,
    )
    await client2.query('ROLLBACK')
  } finally {
    client2.release()
  }
  assert.equal(await wallet.getWalletBalance(userA), beforeBal)
})
