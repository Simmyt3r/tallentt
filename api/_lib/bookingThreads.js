import { query, getClient } from './db.js'
import {GIG_FEE_BPS,LIVE_BOOK_FEE_BPS,LIVE_BOOK_SURCHARGE_BPS} from '../../shared/monetization.js'
import { bookingError, requireBookingId, requireAmount, assertNegotiable, assertOfferWithinRange, assertPriceEditable, messageText, canShareContacts } from './bookingRules.js'
import { lifecycleHistory } from './bookingLifecycle.js'
import { dispatchStoredNotifications } from './pushNotifications.js'
import { upsertDealReadState } from './myDeals.js'

export async function withBooking(userId, escrowId, operation) {
  requireBookingId(escrowId)
  const client = await getClient()
  let result
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      `SELECT e.*, h.hat_title, h.role AS hat_role, h.category AS hat_category, h.lga AS hat_lga,
              h.hiring_duration, h.price_negotiable, h.price_type, h.price_min, h.price_max,
              h.currency AS hat_currency, h.rate_unit, h.rate_unit_custom, h.user_id AS hat_owner_id,
              a.status AS application_status, a.message AS application_message, a.created_at AS application_created_at
       FROM escrows e
       JOIN hats h ON h.id = e.hat_id
       LEFT JOIN applications a ON a.id = e.application_id
       WHERE e.id = $1 AND ($2 = e.client_id OR $2 = e.talent_id) FOR UPDATE OF e`,
      [escrowId, userId],
    )
    if (!rows[0]) throw bookingError(404, 'Booking not found.')
    result = await operation(client, rows[0])
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  // Push configuration and delivery use the pool too. Release the transaction
  // connection first so a single-connection pool cannot wait on itself.
  const pushNotifications = result?.__pushNotifications || []
  if (pushNotifications.length) await dispatchStoredNotifications(pushNotifications)
  if (result && typeof result === 'object' && '__pushNotifications' in result) {
    const { __pushNotifications, ...publicResult } = result
    return publicResult
  }
  return result
}

export async function getConversations(userId, before) {
  if (before) requireBookingId(before)
  const { rows } = await query(
    `SELECT e.id, e.hat_id, e.amount, e.currency, e.pay_unit, e.agreed_at, e.request_kind, e.application_id,
            e.status, e.work_status, e.created_at, h.hat_title, h.price_type,
            COALESCE(e.messages_updated_at,e.created_at) AS last_at,
            (SELECT m.body FROM booking_messages m WHERE m.escrow_id=e.id AND m.kind='message'
             ORDER BY m.id DESC LIMIT 1) AS last_message,
            u.id AS peer_id, u.username AS peer_username, u.avatar_url AS peer_avatar,
            u.full_name AS peer_full_name, u.role AS peer_role, u.company_suffix AS peer_company_suffix,
            (SELECT COUNT(*)::int FROM booking_messages m
             WHERE m.escrow_id = e.id AND m.recipient_id = $1 AND m.kind = 'message' AND m.read_at IS NULL) AS unread_count
     FROM escrows e JOIN hats h ON h.id = e.hat_id
     JOIN users u ON u.id = CASE WHEN e.client_id = $1 THEN e.talent_id ELSE e.client_id END
     WHERE (e.client_id = $1 OR e.talent_id = $1)
       AND NOT EXISTS (
         SELECT 1 FROM conversation_visibility cv
         WHERE cv.user_id = $1 AND cv.escrow_id = e.id
           AND COALESCE(e.messages_updated_at, e.created_at) <= cv.hidden_at
       )
       AND ($2::uuid IS NULL OR (COALESCE(e.messages_updated_at, e.created_at), e.id) <
         (SELECT COALESCE(messages_updated_at, created_at), id FROM escrows WHERE id = $2 AND (client_id = $1 OR talent_id = $1)))
     ORDER BY COALESCE(e.messages_updated_at, e.created_at) DESC, e.id DESC LIMIT 51`,
    [userId, before || null],
  )
  return { conversations: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null }
}

// This is private inbox hiding, never destruction of messages or escrow
// records needed for dispute, refund or payment audit.
export async function hideConversation(userId, escrowId) {
  requireBookingId(escrowId)
  const { rows } = await query(
    `INSERT INTO conversation_visibility (user_id, escrow_id, hidden_at)
     SELECT $1, id, NOW() FROM escrows
     WHERE id = $2 AND (client_id = $1 OR talent_id = $1)
     ON CONFLICT (user_id, escrow_id) DO UPDATE SET hidden_at = EXCLUDED.hidden_at
     RETURNING escrow_id`,
    [userId, escrowId],
  )
  if (!rows.length) throw bookingError(404, 'Conversation not found.')
  return { hidden: true }
}

export async function getNegotiations(userId, before) {
  if (before) requireBookingId(before)
  const { rows } = await query(
    `SELECT e.id, e.hat_id, e.amount, e.currency, e.pay_unit, e.agreed_at,
            e.status, e.contacts_unlocked, e.checkout_locked_at, e.request_kind, e.application_id,
            e.created_at, h.hat_title, h.role AS hat_role, h.price_type, h.price_negotiable, h.price_min, h.price_max,
            a.status AS application_status,
            e.client_id = $1 AS is_client,
            u.id AS peer_id, u.username AS peer_username, u.avatar_url AS peer_avatar,
            u.full_name AS peer_full_name, u.role AS peer_role, u.company_suffix AS peer_company_suffix,
            (SELECT m.id::text FROM booking_messages m WHERE m.escrow_id = e.id AND m.offer_status = 'pending' LIMIT 1) AS pending_offer_id,
            (SELECT m.sender_id FROM booking_messages m WHERE m.escrow_id = e.id AND m.offer_status = 'pending' LIMIT 1) AS pending_offer_sender_id,
            (SELECT m.amount FROM booking_messages m WHERE m.escrow_id = e.id AND m.offer_status = 'pending' LIMIT 1) AS pending_offer_amount,
            EXISTS (SELECT 1 FROM booking_messages m WHERE m.escrow_id = e.id AND m.kind = 'offer') AS has_offers
     FROM escrows e JOIN hats h ON h.id = e.hat_id
     LEFT JOIN applications a ON a.id = e.application_id
     JOIN users u ON u.id = CASE WHEN e.client_id = $1 THEN e.talent_id ELSE e.client_id END
     WHERE (e.client_id = $1 OR e.talent_id = $1)
       AND (h.price_type = 'range' OR h.price_negotiable = TRUE)
       AND EXISTS (
         SELECT 1
         FROM booking_messages negotiation_offer
         WHERE negotiation_offer.escrow_id = e.id
           AND negotiation_offer.kind = 'offer'
       )
       AND ($2::uuid IS NULL OR (e.created_at, e.id) <
         (SELECT created_at, id FROM escrows WHERE id = $2 AND (client_id = $1 OR talent_id = $1)))
     ORDER BY e.created_at DESC, e.id DESC LIMIT 51`,
    [userId, before || null],
  )
  return { negotiations: rows.slice(0, 50), nextCursor: rows.length > 50 ? rows[49].id : null }
}

export async function getThread(userId, escrowId, before, eventsBefore, { markRead = false } = {}) {
  if (before && !/^[1-9]\d{0,18}$/.test(before)) throw bookingError(400, 'Invalid message cursor.')
  return withBooking(userId, escrowId, async (client, escrow) => {
    if (markRead) {
      await upsertDealReadState(client.query.bind(client), userId, 'escrow', escrow.id)
      if (escrow.application_id) {
        await upsertDealReadState(client.query.bind(client), userId, 'application', escrow.application_id)
      }
      await client.query(
        `UPDATE notifications SET read_at = COALESCE(read_at, NOW())
         WHERE user_id = $1 AND read_at IS NULL
           AND (metadata->>'escrow_id' = $2::text OR ($3::uuid IS NOT NULL AND metadata->>'application_id' = $3::text))`,
        [userId, escrow.id, escrow.application_id || null],
      )
    }
    const { rows } = await client.query(
      `SELECT m.id::text, m.sender_id, m.kind, m.body, m.amount, m.currency, m.pay_unit,
              m.offer_status, m.read_at, m.created_at, m.updated_at,m.reply_to_id::text,
              reply.body AS reply_body,reply.sender_id AS reply_sender_id
       FROM booking_messages m LEFT JOIN booking_messages reply
         ON reply.id=m.reply_to_id AND reply.escrow_id=m.escrow_id
       WHERE m.escrow_id = $1 AND ($2::bigint IS NULL OR m.id < $2)
       ORDER BY m.id DESC LIMIT 51`, [escrowId, before || null],
    )
    const { rows: offers } = await client.query(
      `SELECT id::text, sender_id, kind, body, amount, currency, pay_unit, offer_status, created_at, updated_at
       FROM booking_messages WHERE escrow_id = $1 AND offer_status = 'pending'`, [escrowId],
    )
    const { rows: offerHistory } = await client.query(
      `SELECT id::text, sender_id, recipient_id, kind, body, amount, currency, pay_unit, offer_status, created_at, updated_at
       FROM booking_messages WHERE escrow_id = $1 AND kind = 'offer'
       ORDER BY id ASC LIMIT 200`, [escrowId],
    )
    const peerId = userId === escrow.client_id ? escrow.talent_id : escrow.client_id
    const { rows: peers } = await client.query(
      `SELECT id, username, full_name, role, company_suffix, avatar_url,
              CASE WHEN $2 THEN email ELSE NULL END AS email,
              CASE WHEN $2 THEN phone ELSE NULL END AS phone
       FROM users WHERE id = $1`,
      [peerId, canShareContacts(escrow)],
    )
    let isBlocked = false
    let blockedByMe = false
    const { rows: relMeta } = await client.query(
      `SELECT to_regclass('associate_links') AS assoc_rel,
              EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='associate_links' AND column_name='blocked_by') AS has_blocked_by`,
    )
    if (relMeta[0]?.assoc_rel && peerId) {
      const hasBlockedBy = Boolean(relMeta[0]?.has_blocked_by)
      const { rows: linkRows } = await client.query(
        `SELECT status, requester_id${hasBlockedBy ? ', blocked_by' : ''}
         FROM associate_links
         WHERE member_low = LEAST($1::uuid, $2::uuid) AND member_high = GREATEST($1::uuid, $2::uuid)
         LIMIT 1`,
        [userId, peerId],
      )
      if (linkRows[0]?.status === 'blocked') {
        isBlocked = true
        const blocker = hasBlockedBy ? (linkRows[0].blocked_by || linkRows[0].requester_id) : linkRows[0].requester_id
        blockedByMe = blocker === userId
      }
    }
    // Show an audited cancellation reason to either participant; no other deal can read it.
    const {rows:cancellationSchema}=await client.query("SELECT to_regclass('deal_cancellation_records') AS relation")
    const cancellation=cancellationSchema[0]?.relation
      ? (await client.query("SELECT reason,cancelled_by,cancelled_at FROM deal_cancellation_records WHERE escrow_id=$1",[escrowId])).rows[0]||null
      : null
    const dealClosed = ['cancelled', 'refunded'].includes(escrow.status)
      || ['rejected', 'withdrawn'].includes(escrow.application_status)
    const dealSealed = Boolean(
      escrow.agreed_at
      || escrow.application_status === 'accepted'
      || ['secured', 'released'].includes(escrow.status)
      || escrow.checkout_locked_at,
    )
    // Explicit fields keep provider references and other internal metadata private.
    return {
      thread: { id: escrow.id, deal_kind: 'escrow',
        deal_type: (escrow.request_kind === 'application' || Boolean(escrow.application_id)) ? 'application' : 'booking',
        hat_id: escrow.hat_id, hat_title: escrow.hat_title,
        hat_role: escrow.hat_role || null, category: escrow.hat_category || null,
        hat_lga: escrow.hat_lga || null, hiring_duration: escrow.hiring_duration || null,
        hat_owner_id: escrow.hat_owner_id || null,
        amount: escrow.amount, currency: escrow.currency || escrow.hat_currency || 'NGN',
        pay_unit: escrow.pay_unit || (escrow.rate_unit === 'custom' ? escrow.rate_unit_custom : escrow.rate_unit) || null,
        agreed_at: escrow.agreed_at, request_kind: escrow.request_kind, application_id: escrow.application_id,
        application_status: escrow.application_status || null,
        application_message: escrow.application_message || null,
        application_created_at: escrow.application_created_at || null,
        price_type: escrow.price_type, price_min: escrow.price_min, price_max: escrow.price_max,
        status: escrow.status, is_client: userId === escrow.client_id,
        created_at: escrow.created_at, funded_at: escrow.funded_at || null,
        gig_fee_terms_available: escrow.status==='not_funded'
          ? (escrow.currency||escrow.hat_currency||'NGN')==='NGN' : Object.hasOwn(escrow,'gig_fee_bps'),
        gig_fee_bps: escrow.status==='not_funded'?(escrow.source_stream_id?LIVE_BOOK_FEE_BPS:GIG_FEE_BPS):(escrow.gig_fee_bps??null),
        source_stream_id: escrow.source_stream_id || null,
        live_book_surcharge_bps: escrow.source_stream_id ? LIVE_BOOK_SURCHARGE_BPS : 0,
        work_status: escrow.work_status, work_version: escrow.work_version,
        start_released_amount: escrow.start_released_amount, work_started_at: escrow.work_started_at,
        contacts_unlocked: canShareContacts(escrow), price_negotiable: escrow.price_negotiable,
        checkout_locked_at: escrow.checkout_locked_at, card_checkout_started: Boolean(escrow.checkout_reference),
        is_blocked: isBlocked, blocked_by_me: blockedByMe,
        peer: peers[0], pending_offer: (dealClosed || dealSealed) ? null : (offers[0] || null) },
      cancellation,
      offers: offerHistory,
      messages: rows.slice(0, 50).reverse(), nextCursor: rows.length > 50 ? rows[49].id : null,
      ...(await lifecycleHistory(client, escrowId, eventsBefore)),
    }
  })
}

async function notifyThread(client, escrow, senderId, title, isOffer = false) {
  const peerId = senderId === escrow.client_id ? escrow.talent_id : escrow.client_id
  // Offer alerts lead to the negotiation center; chat alerts stay in messages.
  const type = isOffer ? 'booking_offer' : 'booking_message'
  const { rows } = await client.query(
    `INSERT INTO notifications (user_id, type, title, body, link_url, metadata)
     SELECT $1, $2, $3, $4, $5, $6::jsonb
     WHERE NOT EXISTS (SELECT 1 FROM notifications
       WHERE user_id = $1 AND type = $2 AND read_at IS NULL AND metadata->>'escrow_id' = $7)
     RETURNING id, user_id, type, title, body, link_url, metadata, read_at, created_at`,
    [peerId, type, title, isOffer ? 'Open the negotiation center to review the offer.' : 'Open the booking conversation to view the update.',
      `${isOffer ? '/negotiations' : '/messages'}?escrow=${escrow.id}`, JSON.stringify({ escrow_id: escrow.id }), escrow.id],
  )
  return rows[0] || null
}

export async function threadAction(userId, body) {
  return withBooking(userId, body.escrow_id, async (client, escrow) => {
    if (body.action === 'read_messages') {
      if (typeof body.through_id !== 'string' || !/^[1-9]\d{0,18}$/.test(body.through_id)) {
        throw bookingError(400, 'Invalid message cursor.')
      }
      await client.query(
        `UPDATE booking_messages SET read_at = COALESCE(read_at, NOW())
         WHERE escrow_id = $1 AND recipient_id = $2 AND kind = 'message' AND id <= $3::bigint`,
        [escrow.id, userId, body.through_id],
      )
      await client.query(
        `UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND type = 'booking_message'
         AND read_at IS NULL AND metadata->>'escrow_id' = $2
         AND NOT EXISTS (SELECT 1 FROM booking_messages WHERE escrow_id = $2::uuid AND recipient_id = $1 AND kind = 'message' AND read_at IS NULL)`,
        [userId, escrow.id],
      )
      await upsertDealReadState(client.query.bind(client), userId, 'escrow', escrow.id)
      return { ok: true }
    }
    if (body.action === 'read_offers') {
      await client.query(
        `UPDATE booking_messages SET read_at = COALESCE(read_at, NOW())
         WHERE escrow_id = $1 AND recipient_id = $2 AND kind = 'offer'`,
        [escrow.id, userId],
      )
      await client.query(
        `UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND type = 'booking_offer'
         AND read_at IS NULL AND metadata->>'escrow_id' = $2`,
        [userId, escrow.id],
      )
      await upsertDealReadState(client.query.bind(client), userId, 'escrow', escrow.id)
      return { ok: true }
    }
    if (['send_message', 'make_offer'].includes(body.action)) {
      requireBookingId(body.client_token)
      const { rows: duplicate } = await client.query(
        `SELECT id::text FROM booking_messages WHERE escrow_id = $1 AND sender_id = $2 AND client_token = $3`,
        [escrow.id, userId, body.client_token],
      )
      if (duplicate[0]) return { id: duplicate[0].id, alreadyProcessed: true }
    }
    if (['cancelled', 'refunded'].includes(escrow.status)
      || ['rejected', 'withdrawn'].includes(escrow.application_status)) {
      throw bookingError(409, 'This deal is closed. Its conversation is read-only.')
    }

    if (body.action === 'send_message' || body.action === 'make_offer') {
      const isOffer = body.action === 'make_offer'
      const text = messageText(isOffer ? (body.body ?? '') : body.body, escrow, !isOffer)
      if(body.reply_to_id!=null){
        if(isOffer || typeof body.reply_to_id!=='string' || !/^[1-9]\d{0,18}$/.test(body.reply_to_id))
          throw bookingError(400,'Invalid reply message.')
        const {rows:reply}=await client.query(`SELECT id FROM booking_messages
          WHERE id=$1 AND escrow_id=$2 AND kind='message'`,[body.reply_to_id,escrow.id])
        if(!reply.length)throw bookingError(400,'Reply message does not belong to this conversation.')
      }
      if (isOffer) {
        assertNegotiable(escrow)
        assertOfferWithinRange(escrow, body.amount)
        const { rows: pending } = await client.query(
          `SELECT id::text FROM booking_messages WHERE escrow_id = $1 AND offer_status = 'pending'`, [escrow.id],
        )
        if (body.expected_offer_id !== (pending[0]?.id || null)) {
          throw bookingError(409, 'The offer changed. Review the latest offer before sending a counteroffer.')
        }
        await client.query(
          `UPDATE booking_messages SET offer_status = 'superseded', updated_at = NOW(), read_at = NOW()
           WHERE escrow_id = $1 AND offer_status = 'pending'`, [escrow.id],
        )
      }
      const { rows: rate } = await client.query(
        `SELECT COUNT(*)::int AS count FROM booking_messages
         WHERE escrow_id = $1 AND sender_id = $2 AND created_at > NOW() - INTERVAL '1 minute'`, [escrow.id, userId],
      )
      if (rate[0].count >= 20) throw bookingError(429, 'Too many messages. Please wait a minute.')
      const { rows } = await client.query(
        `INSERT INTO booking_messages (escrow_id, sender_id, kind, body, amount, currency, pay_unit, offer_status, client_token, recipient_id, reply_to_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id::text`,
        [escrow.id, userId, isOffer ? 'offer' : 'message', text,
          isOffer ? body.amount : null,
          isOffer ? (escrow.currency || escrow.hat_currency || 'NGN') : null,
          isOffer ? (escrow.pay_unit || (escrow.rate_unit === 'custom' ? escrow.rate_unit_custom : escrow.rate_unit) || null) : null,
          isOffer ? 'pending' : null, body.client_token,
          userId === escrow.client_id ? escrow.talent_id : escrow.client_id,body.reply_to_id??null],
      )
      const notification = await notifyThread(client, escrow, userId, isOffer ? 'New price offer' : 'New booking message', isOffer)
      await client.query(`UPDATE escrows SET messages_updated_at = NOW() WHERE id = $1`, [escrow.id])
      await upsertDealReadState(client.query.bind(client), userId, 'escrow', escrow.id)
      if (escrow.application_id) {
        await upsertDealReadState(client.query.bind(client), userId, 'application', escrow.application_id)
      }
      return { id: rows[0].id, __pushNotifications: notification ? [notification] : [] }
    }

    if (body.action === 'respond_offer') {
      if (typeof body.offer_id !== 'string' || !/^[1-9]\d{0,18}$/.test(body.offer_id)
        || !['accepted', 'declined', 'withdrawn'].includes(body.status)) {
        throw bookingError(400, 'Choose a valid offer and response.')
      }
      const { rows } = await client.query(
        `SELECT * FROM booking_messages WHERE id = $1 AND escrow_id = $2 AND kind = 'offer'`,
        [body.offer_id, escrow.id],
      )
      const offer = rows[0]
      if (!offer) throw bookingError(404, 'Offer not found.')
      const isOwn = offer.sender_id === userId
      if ((isOwn && body.status !== 'withdrawn') || (!isOwn && body.status === 'withdrawn')) {
        throw bookingError(403, 'Only the recipient can accept or decline an offer; only the sender can withdraw it.')
      }
      if (offer.offer_status === body.status) return { ok: true, alreadyProcessed: true }
      assertPriceEditable(escrow)
      if (offer.offer_status !== 'pending') throw bookingError(409, 'This offer is no longer pending.')
      await client.query(
        `UPDATE booking_messages SET offer_status = $1, updated_at = NOW(), read_at = NULL, recipient_id = $3 WHERE id = $2`,
        [body.status, body.offer_id, userId === escrow.client_id ? escrow.talent_id : escrow.client_id],
      )
      if (body.status === 'accepted') {
        await client.query(
          `UPDATE escrows SET amount = $1, currency = COALESCE($3, currency),
           pay_unit = COALESCE($4, pay_unit), agreed_at = NOW() WHERE id = $2`,
          [offer.amount, escrow.id, offer.currency, offer.pay_unit],
        )
      }
      const notification = await notifyThread(client, escrow, userId, `Price offer ${body.status}`, true)
      await client.query(`UPDATE escrows SET messages_updated_at = NOW() WHERE id = $1`, [escrow.id])
      await upsertDealReadState(client.query.bind(client), userId, 'escrow', escrow.id)
      if (escrow.application_id) {
        await upsertDealReadState(client.query.bind(client), userId, 'application', escrow.application_id)
      }
      return { ok: true, __pushNotifications: notification ? [notification] : [] }
    }
    throw bookingError(400, 'Unknown messaging action.')
  })
}

export async function assertNoPendingOffer(client, escrowId) {
  const { rows } = await client.query(
    `SELECT id FROM booking_messages WHERE escrow_id = $1 AND offer_status = 'pending'`, [escrowId],
  )
  if (rows[0]) throw bookingError(409, 'Accept, decline, or withdraw the pending offer before paying.')
}
