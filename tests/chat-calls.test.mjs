import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

let pool, db, chatCalls
const userA = randomUUID(), userB = randomUUID(), stranger = randomUUID()
const hatId = randomUUID(), dealId = randomUUID(), assocId = randomUUID(), empId = randomUUID()

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query('ALTER TABLE associate_links ADD COLUMN IF NOT EXISTS blocked_by UUID REFERENCES users(id) ON DELETE SET NULL')
  for (const [id, name, role] of [
    [userA, 'chat_alpha', 'dual'],
    [userB, 'chat_beta', 'dual'],
    [stranger, 'chat_stranger', 'dual'],
  ]) {
    await pool.query(
      'INSERT INTO users(id,full_name,username,email,password_hash,role) VALUES($1,$2,$2,$3,$4,$5)',
      [id, name, name + '@example.test', 'hash', role],
    )
  }
  await pool.query(
    "INSERT INTO hats(id,user_id,hat_title,hat_name,username,category) VALUES($1,$2,'Design','Design','chat_beta','Design')",
    [hatId, userB],
  )
  // Unfunded Bento deal
  await pool.query(
    `INSERT INTO escrows(id,hat_id,client_id,talent_id,amount,status,contacts_unlocked)
     VALUES($1,$2,$3,$4,1500,'not_funded',false)`,
    [dealId, hatId, userA, userB],
  )
  // Associate chat thread
  await pool.query(
    `INSERT INTO community_threads(id,initiator_id,recipient_id,status) VALUES($1,$2,$3,'accepted')`,
    [assocId, userA, userB],
  )
  // Employment agreement
  await pool.query(
    `INSERT INTO employment_agreements(id,employer_id,talent_id,status,employer_accepted_at,terms)
     VALUES($1,$2,$3,'pending',NOW(),$4::jsonb)`,
    [empId, userA, userB, JSON.stringify({ role: 'Designer', salary: 50000, start_on: '2026-10-01', due_day: 28 })],
  )
  chatCalls = await import('../api/_lib/chatCalls.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('chatCalls allows audio/video signaling on unfunded Bento, Associate, and Employment chats', async () => {
  for (const [kind, threadId] of [['bento', dealId], ['associates', assocId], ['employment', empId]]) {
    await assert.rejects(
      chatCalls.chatCallAction(stranger, { action: 'start_chat_call', kind, thread_id: threadId, mode: 'audio' }),
      { status: 404 },
    )
    const started = await chatCalls.chatCallAction(userA, {
      action: 'start_chat_call', kind, thread_id: threadId, mode: 'video',
    })
    assert.ok(started.id)
    const incoming = await chatCalls.getChatCall(userB, kind, threadId)
    assert.equal(incoming.call.id, started.id)
    assert.equal(incoming.call.mode, 'video')
    await chatCalls.chatCallAction(userA, {
      action: 'chat_call_signal', call_id: started.id, kind: 'offer', payload: { type: 'offer', sdp: 'v=0' },
    })
    await chatCalls.chatCallAction(userB, { action: 'accept_chat_call', call_id: started.id })
    const fetched = await chatCalls.getChatCall(userB, kind, threadId)
    assert.equal(fetched.call.status, 'accepted')
    assert.equal(fetched.signals[0].kind, 'offer')
    await chatCalls.chatCallAction(userB, { action: 'end_chat_call', call_id: started.id })
    assert.equal((await chatCalls.getChatCall(userA, kind, threadId)).call, null)
  }
})

test('chatCalls blocks calling when users are blocked and enforces caller/callee rules', async () => {
  const pairLow = userA < userB ? userA : userB
  const pairHigh = userA < userB ? userB : userA
  await pool.query(
    `INSERT INTO associate_links(id,member_low,member_high,requester_id,status,blocked_by)
     VALUES($1,$2,$3,$4,'blocked',$4)`,
    [randomUUID(), pairLow, pairHigh, userA],
  )
  await assert.rejects(
    chatCalls.chatCallAction(userA, { action: 'start_chat_call', kind: 'bento', thread_id: dealId, mode: 'audio' }),
    { status: 403 },
  )
  await assert.rejects(
    chatCalls.chatCallAction(userB, { action: 'start_chat_call', kind: 'employment', thread_id: empId, mode: 'video' }),
    { status: 403 },
  )
  await pool.query('DELETE FROM associate_links WHERE member_low=$1 AND member_high=$2', [pairLow, pairHigh])
  await pool.query("UPDATE community_threads SET status='blocked' WHERE id=$1", [assocId])
  await assert.rejects(
    chatCalls.chatCallAction(userA, { action: 'start_chat_call', kind: 'associates', thread_id: assocId, mode: 'audio' }),
    { status: 403 },
  )
})
