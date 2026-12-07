import { randomUUID } from 'node:crypto'
import {employmentGet,employmentAction} from '../_lib/employment.js'
import {getMilestoneSeals,milestoneSealAction} from '../_lib/milestoneSeals.js'
import {hideInboxThread} from '../_lib/inboxHidden.js'
import {getDealAgreement,verifyAgreementToken} from '../_lib/dealAgreement.js'
import {cancelUnfundedDeal} from '../_lib/dealCancellation.js'
import {reviewAction,reviewJobs} from '../_lib/reputation.js'
// Path: api/escrows/index.js
import { query, getClient } from '../_lib/db.js'
import { getDealCall, dealCallAction } from '../_lib/dealCalls.js'
import {communityChatsGet,communityChatsAction} from '../_lib/communityChats.js'
import {associatesGet,associatesAction} from '../_lib/associates.js'
import {getContentPrivacy,updateContentPrivacy,assertShowroomInquiryAllowed} from '../_lib/contentPrivacy.js'
import { getSessionUser } from '../_lib/auth.js'
import {talentAdvertisingPolicy,talentAdvertisingAction} from '../_lib/adPlacements.js'
import {advertisingGet,advertisingCreatives,advertisingAction} from '../_lib/adCampaigns.js'
import { billingOverview, buySubscription, requestBusinessVerification } from '../_lib/billing.js'
import { json, methodNotAllowed, readBody, readRawBody } from '../_lib/http.js'
import { verifyPaystackSignedWebhook, verifyPaystackTransaction, initiateTransfer } from '../_lib/paystack.js'
import { getWalletBalance, creditWallet, debitWallet, applyVerifiedTopup } from '../_lib/wallet.js'
import {findWalletRecipient,transferWalletBalance} from '../_lib/walletPeerTransfers.js'
import { applyVerifiedLegacyBookingCharge } from '../_lib/bookingCheckout.js'
import { notifyWithdrawalFailed, notifyWithdrawalStarted } from '../_lib/notifications.js'
import { getConversations, getNegotiations, getThread, threadAction, hideConversation } from '../_lib/bookingThreads.js'
import { bookingError, requireBookingId, requireAmount, messageText } from '../_lib/bookingRules.js'
import { emitMyDealsEvent, getApplicationDealDetail, getMyDeals, getMyDealsCount, getMyDealsPage, markAllDealsRead, markDealRead, respondBookingRequest, writeBookingCreatedNotifications } from '../_lib/myDeals.js'
import { dispatchStoredNotifications } from '../_lib/pushNotifications.js'

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  // GET /api/escrows?mine=1 — "My Bookings" (escrows created as a client).
  // GET /api/escrows?wallet=1 — wallet balance + transaction history.
  // Both folded into this same function (Vercel Hobby's 12-function cap)
  // rather than dedicated /api/bookings or /api/wallet endpoints.
  if (req.method === 'GET') {
    try {
      const publicUrl = new URL(req.url,`http://${req.headers.host}`)
      if(publicUrl.searchParams.has('verify_agreement'))
        return json(res,200,await verifyAgreementToken(publicUrl.searchParams.get('verify_agreement')))
      const session = getSessionUser(req)
      if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })

      const url = new URL(req.url, `http://${req.headers.host}`)
      if(url.searchParams.get('ad_policy')==='1')return json(res,200,await talentAdvertisingPolicy(session.sub))
      if(url.searchParams.get('advertising')==='1')return json(res,200,await advertisingGet(session.sub))
      if(url.searchParams.get('ad_creatives'))return json(res,200,await advertisingCreatives(session.sub,url.searchParams.get('ad_creatives')))
      if(url.searchParams.get('milestone_seals')==='1')return json(res,200,await getMilestoneSeals(session.sub))
      if(url.searchParams.has('deal_agreement'))return json(res,200,await getDealAgreement(session.sub,url.searchParams.get('deal_agreement')))
      if(url.searchParams.get('billing')==='1')return json(res,200,await billingOverview(session.sub))
      if(url.searchParams.has('review_jobs'))return json(res,200,await reviewJobs(session.sub,url.searchParams.get('review_jobs')))
      if(url.searchParams.has('employment')||url.searchParams.has('employment_id'))
        return json(res,200,await employmentGet(session.sub,url.searchParams))

      // Settings reads these even when General is selected. Return the
      // authenticated subscriber's policies, including safe migration defaults.
      if(url.searchParams.get('content_privacy')==='1')
        return json(res,200,await getContentPrivacy(session.sub))
      if(url.searchParams.has('associates')||url.searchParams.has('associate_privacy'))
        return json(res,200,await associatesGet(session.sub,url.searchParams))
      if(url.searchParams.has('community')||url.searchParams.has('community_thread')||
        url.searchParams.has('community_users'))
        return json(res,200,await communityChatsGet(session.sub,url.searchParams))
      if (url.searchParams.get('my_disputes') === '1') {
        // Only the two parties may see their dispute history, including
        // reasons, settlement notes and the amount still held.
        const { rows } = await query(`SELECT d.escrow_id, d.reason, d.status,
                 d.created_at, d.resolved_at, d.resolution_note,
                 e.amount, e.start_released_amount, e.work_status,
                 h.hat_title, c.username AS client_username, t.username AS talent_username
          FROM booking_disputes d
          JOIN escrows e ON e.id = d.escrow_id
          JOIN hats h ON h.id = e.hat_id
          JOIN users c ON c.id = e.client_id
          JOIN users t ON t.id = e.talent_id
          WHERE e.client_id = $1 OR e.talent_id = $1
          ORDER BY d.created_at DESC, d.escrow_id DESC LIMIT 100`, [session.sub])
        return json(res, 200, { disputes: rows })
      }
      if (url.searchParams.get('deal_call') === '1')
        return json(res,200,await getDealCall(session.sub,url.searchParams.get('escrow_id'),url.searchParams.get('after')))
      if (url.searchParams.get('conversations') === '1') {
        return json(res, 200, await getConversations(session.sub, url.searchParams.get('before')))
      }
      if (url.searchParams.get('negotiations') === '1') {
        return json(res, 200, await getNegotiations(session.sub, url.searchParams.get('before')))
      }
      if (url.searchParams.get('messages') === '1') {
        return json(res, 200, await getThread(session.sub, url.searchParams.get('escrow_id'), url.searchParams.get('before'), url.searchParams.get('events_before'), {
          markRead: url.searchParams.get('mark_read') === '1',
        }))
      }
      if (url.searchParams.get('application_detail') === '1') {
        const markRead = url.searchParams.get('mark_read') === '1'
        const appDetail = await getApplicationDealDetail(session.sub, url.searchParams.get('application_id'), { markRead })
        if (appDetail.escrowId) {
          return json(res, 200, await getThread(session.sub, appDetail.escrowId, url.searchParams.get('before'), url.searchParams.get('events_before'), { markRead }))
        }
        return json(res, 200, appDetail)
      }
      if (url.searchParams.get('landing_context') === '1') {
        const { rows } = await query(
          `SELECT EXISTS (
             SELECT 1 FROM escrows
             WHERE client_id = $1 AND status IN ('not_funded', 'secured')
               AND COALESCE(contacts_unlocked, false) = true
           ) AS has_active_client_deals`,
          [session.sub],
        )
        return json(res, 200, { hasActiveClientDeals: rows[0]?.has_active_client_deals === true })
      }
      if (url.searchParams.get('deals_count') === '1') {
        return json(res, 200, await getMyDealsCount(session.sub))
      }
      if (url.searchParams.get('deals') === '1') {
        const filter = url.searchParams.get('filter')
        const search = url.searchParams.get('q') ?? url.searchParams.get('search') ?? ''
        const role = url.searchParams.get('role')
        const tab = url.searchParams.get('tab')
        const before = url.searchParams.get('before')
        if (filter || search || before || role || tab || url.searchParams.get('unified') === '1') {
          return json(res, 200, await getMyDealsPage(session.sub, {
            filter: filter || null,
            search,
            role: role || 'all',
            tab: tab || null,
            before,
          }))
        }
        return json(res, 200, await getMyDeals(session.sub))
      }

      if(url.searchParams.has('wallet_recipient'))return json(res,200,{recipient:await findWalletRecipient(session.sub,url.searchParams.get('wallet_recipient'))})
      if (url.searchParams.get('wallet') === '1') {
        const balance = await getWalletBalance(session.sub)
        const {rows:schema}=await query("SELECT to_regclass('wallet_transfer_requests') AS transfer_table")
        const peerEnabled=Boolean(schema[0]?.transfer_table)
        const {rows:transactions}=await query(`SELECT wt.id,wt.type,wt.amount,wt.balance_after,wt.status,wt.reference,wt.escrow_id,wt.created_at,
             cp.username AS counterparty_username,cp.full_name AS counterparty_full_name,
             cp.role AS counterparty_role,cp.company_suffix AS counterparty_company_suffix,
             cp.avatar_url AS counterparty_avatar
          FROM wallet_transactions wt
          LEFT JOIN escrows e ON e.id=wt.escrow_id
          ${peerEnabled ? "LEFT JOIN wallet_transfer_requests tr ON tr.id=wt.transfer_id" : ""}
          LEFT JOIN users cp ON cp.id=${peerEnabled
            ? "CASE WHEN tr.id IS NOT NULL THEN CASE WHEN tr.sender_id=wt.user_id THEN tr.recipient_id ELSE tr.sender_id END WHEN e.client_id=wt.user_id THEN e.talent_id ELSE e.client_id END"
            : "CASE WHEN e.client_id=wt.user_id THEN e.talent_id ELSE e.client_id END"}
          WHERE wt.user_id=$1 ORDER BY wt.created_at DESC LIMIT 100`,[session.sub])
        return json(res, 200, { wallet: { balance, transactions } })
      }

      if (url.searchParams.get('mine') !== '1') {
        return methodNotAllowed(res, ['POST'])
      }

      const { rows } = await query(
        `SELECT e.id, e.hat_id, e.client_id, e.talent_id, e.amount, e.status,
                e.contacts_unlocked, e.created_at, e.released_at, e.work_status, e.work_version,
                h.hat_title, h.category, h.role as hat_role, h.currency,
                u.id as talent_user_id, u.username as talent_username,
                u.full_name as talent_full_name, u.avatar_url as talent_avatar,
                u.role as talent_role, u.company_suffix as talent_company_suffix,
                (SELECT m.url FROM hat_media m WHERE m.hat_id = h.id ORDER BY m.created_at LIMIT 1) as hat_thumbnail
         FROM escrows e
         JOIN hats h ON h.id = e.hat_id
         LEFT JOIN users u ON u.id = e.talent_id
         WHERE e.client_id = $1
         ORDER BY e.created_at DESC`,
        [session.sub],
      )
      return json(res, 200, { bookings: rows })
    } catch (err) {
      if (!err.status) console.error(err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to fetch bookings' })
    }
  }

  if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])

  // Accept Paystack's current timestamped signature and the legacy HMAC
  // header while accounts migrate. The webhook shares this function with
  // authenticated application POSTs to stay inside serverless limits.
  const signatures={
    newSignature:req.headers['paystack-signature'],
    legacySignature:req.headers['x-paystack-signature'],
  }
  if(signatures.newSignature!==undefined||signatures.legacySignature!==undefined){
    return handlePaystackWebhook(req,res,signatures)
  }

  try {
    const session = getSessionUser(req)
    if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })

    const body = await readBody(req)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'A JSON object is required.' })
    if(['ad_policy_accept','ad_detach'].includes(body.action))return json(res,200,await talentAdvertisingAction(session.sub,body))
    if(['ad_register','ad_create','ad_edit','ad_creative_add','ad_submit'].includes(body.action))return json(res,200,await advertisingAction(session.sub,body))
    if(['seal_create','seal_sign','seal_cancel'].includes(body.action))return json(res,200,await milestoneSealAction(session.sub,body))
    if(body.action==='cancel_unfunded_deal')return json(res,200,await cancelUnfundedDeal(session.sub,body.deal_id,body.reason))
    if(body.action==='billing_subscribe')return json(res,200,await buySubscription(session.sub,body))
    if(body.action==='billing_verify_business')return json(res,200,await requestBusinessVerification(session.sub,body))
    if(['review_submit','review_hide'].includes(body.action))return json(res,200,await reviewAction(session.sub,body))
    if(String(body.action||'').startsWith('employment_'))
      return json(res,200,await employmentAction(session.sub,body))

    // Save only allowlisted content privacy fields for the signed-in user.
    // updateContentPrivacy validates both the field and its permitted values.
    if(body.action==='content_privacy')
      return json(res,200,await updateContentPrivacy(session.sub,body.field,body.value))
    if(String(body.action||'').startsWith('associate_'))
      return json(res,200,await associatesAction(session.sub,body))
    if(['community_start','community_send','community_respond','community_read'].includes(body.action))
      return json(res,200,await communityChatsAction(session.sub,body))
    if (['start_call','accept_call','decline_call','end_call','call_signal'].includes(body.action))
      return json(res,200,await dealCallAction(session.sub,body))
    if (['send_message', 'make_offer', 'respond_offer', 'read_messages', 'read_offers'].includes(body.action)) {
      return json(res, 200, await threadAction(session.sub, body))
    }
    if (body.action === 'hide_conversation') return json(res, 200, await hideConversation(session.sub, body.escrow_id))
    if (body.action === 'inbox_hide_thread') return json(res, 200, await hideInboxThread(session.sub, body.kind, body.thread_id))
    if (body.action === 'respond_booking') {
      return json(res, 200, await respondBookingRequest(session.sub, body.escrow_id, body.status))
    }
    if (body.action === 'mark_deal_read') {
      return json(res, 200, await markDealRead(session.sub, body.deal_kind, body.deal_id))
    }
    if (body.action === 'mark_all_deals_read') {
      return json(res, 200, await markAllDealsRead(session.sub))
    }

    // Wallet actions — dispatched by body.action, same pattern as the
    // fund/release split in api/escrows/[id]/[action].js, kept in this
    // file rather than a dedicated /api/wallet endpoint for the same
    // function-cap reason as the webhook above.
    if (body.action === 'wallet_peer_transfer') return json(res,200,await transferWalletBalance(session.sub,body))
    if (body.action === 'topup') return handleTopup(res, session, body)
    if (body.action === 'withdraw') return handleWithdraw(res, session, body)
    if (body.action) return json(res, 400, { error: 'Unknown booking action.' })

    const { hat_id } = body
    requireBookingId(hat_id)
    const result = await createBooking(session.sub, hat_id, {
      proposedAmount: body.proposed_amount,
      proposalMessage: body.proposal_message,
      sourceStreamId: body.source_stream_id || null,
    })
    return json(res, result.already_exists ? 200 : 201, result)
  } catch (err) {
    if (!err.status) console.error(err)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to update booking' })
  }
}

async function createBooking(userId, hatId, proposal = {}) {
  const client = await getClient()
  let escrow
  let alreadyExists = false
  let notificationBooking = null
  try {
    await client.query('BEGIN')
    // Serialize creation for this hat, including double taps and retries.
    const { rows: hats } = await client.query(`SELECT * FROM hats WHERE id = $1 FOR UPDATE`, [hatId])
    const hat = hats[0]
    if (!hat) throw bookingError(404, 'Hat not found.')
    if (!hat.active || hat.role !== 'talent') throw bookingError(400, 'Only active talent hats can be booked.')
    if (hat.user_id === userId) throw bookingError(400, "You can't book your own hat.")
    if (hat.currency !== 'NGN') throw bookingError(400, 'Booking payments currently support NGN only.')
    const isNegotiable = hat.price_type === 'range' || Boolean(hat.price_negotiable)
    if (!isNegotiable && proposal.proposedAmount != null && proposal.proposedAmount !== '') {
      throw bookingError(409, 'This Hat has a fixed, non-negotiable price.')
    }
    let validatedSourceStreamId = null
    let hasSourceStreamCol = false
    if (proposal.sourceStreamId) {
      requireBookingId(proposal.sourceStreamId)
      const { rows: meta } = await client.query(
        `SELECT to_regclass('live_streams') IS NOT NULL AS has_streams,
                EXISTS (
                  SELECT 1 FROM information_schema.columns
                  WHERE table_name = 'escrows' AND column_name = 'source_stream_id'
                ) AS has_col`,
      )
      hasSourceStreamCol = Boolean(meta[0]?.has_col)
      if (meta[0]?.has_streams) {
        const { rows: streamRows } = await client.query(
          `SELECT id, talent_id FROM live_streams WHERE id = $1`,
          [proposal.sourceStreamId],
        )
        if (!streamRows[0] || streamRows[0].talent_id !== hat.user_id) {
          throw bookingError(400, 'This Live stream does not match the booked Talent Hat.')
        }
        validatedSourceStreamId = streamRows[0].id
      }
    }
    const { rows: existing } = await client.query(
      `SELECT * FROM escrows WHERE hat_id = $1 AND client_id = $2 AND status IN ('not_funded', 'secured')
       ORDER BY created_at DESC LIMIT 1`, [hatId, userId],
    )
    escrow = existing[0]
    if (!escrow) {
      await assertShowroomInquiryAllowed(hat.user_id,userId,client.query.bind(client))
      const amount = Number(hat.price_type === 'range' ? hat.price_min : hat.rate)
      if (!Number.isInteger(amount) || amount <= 0) throw bookingError(400, 'This Hat has no price set yet.')
      const payUnit = hat.rate_unit === 'custom' ? hat.rate_unit_custom : hat.rate_unit
      const agreedAt = isNegotiable ? null : new Date()
      const { rows } = validatedSourceStreamId && hasSourceStreamCol
        ? await client.query(
            `INSERT INTO escrows (hat_id, client_id, talent_id, amount, request_kind, currency, pay_unit, agreed_at, source_stream_id)
             VALUES ($1, $2, $3, $4, 'booking', $5, $6, $7, $8) RETURNING *`,
            [hatId, userId, hat.user_id, amount, hat.currency || 'NGN', payUnit || null, agreedAt, validatedSourceStreamId],
          )
        : await client.query(
            `INSERT INTO escrows (hat_id, client_id, talent_id, amount, request_kind, currency, pay_unit, agreed_at)
             VALUES ($1, $2, $3, $4, 'booking', $5, $6, $7) RETURNING *`,
            [hatId, userId, hat.user_id, amount, hat.currency || 'NGN', payUnit || null, agreedAt],
          )
      escrow = rows[0]

      if (isNegotiable && proposal.proposedAmount != null && proposal.proposedAmount !== '') {
        const proposedAmount = requireAmount(Number(proposal.proposedAmount))
        if (hat.price_type === 'range') {
          const min = hat.price_min == null ? null : Number(hat.price_min)
          const max = hat.price_max == null ? null : Number(hat.price_max)
          if ((min != null && Number.isFinite(min) && proposedAmount < min)
            || (max != null && Number.isFinite(max) && proposedAmount > max)) {
            throw bookingError(409, 'Your proposal must stay within the Hat price range.')
          }
        }
        const proposalText = messageText(typeof proposal.proposalMessage === 'string' ? proposal.proposalMessage : '', escrow, false)
        await client.query(
          `INSERT INTO booking_messages
             (escrow_id, sender_id, recipient_id, kind, body, amount, currency, pay_unit, offer_status, client_token)
           VALUES ($1,$2,$3,'offer',$4,$5,$6,$7,'pending',$8)`,
          [escrow.id, userId, hat.user_id, proposalText, proposedAmount, hat.currency || 'NGN', payUnit || null, randomUUID()],
        )
        await client.query('UPDATE escrows SET messages_updated_at = NOW() WHERE id = $1', [escrow.id])
      }
    }
    alreadyExists = Boolean(existing[0])
    if (!alreadyExists) {
      notificationBooking = await writeBookingCreatedNotifications(client, escrow.id)
    }

    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }

  if (notificationBooking) {
    await dispatchStoredNotifications(notificationBooking.pushNotifications)
    emitMyDealsEvent(
      [notificationBooking.client_id, notificationBooking.talent_id],
      'booking_requested',
    )
  }
  return { escrow, already_exists: alreadyExists }
}

// POST /api/escrows { action: 'topup', reference } — client already ran
// the Paystack popup (see payWithPaystack in src/lib/api.js) and is
// handing us the resulting reference to verify and credit.
async function handleTopup(res, session, body) {
  const reference = typeof body?.reference === 'string' ? body.reference.trim() : ''
  if (!reference) return json(res, 400, { error: 'Payment reference is required.' })

  let txn
  try {
    txn = await verifyPaystackTransaction(reference)
  } catch (err) {
    console.error('Paystack verification failed (topup):',err)
    return json(res,err.retryable===true?503:(err.status||402),{
      error:err.retryable===true?'Payment verification is temporarily unavailable. Please retry.':(err.message||'Could not verify payment.'),
    })
  }

  try {
    const { balance, amount, alreadyProcessed, serviceFee = 0, platformFee = 0, vat = 0, grossAmount } = await applyVerifiedTopup({
      userId: session.sub,
      reference,
      txn,
    })
    return json(res, 200, { balance, amount, alreadyProcessed, serviceFee, platformFee, vat, grossAmount })
  } catch (err) {
    if(!err.status||err.status>=500)console.error('Wallet top-up application failure:',err)
    return json(res,err.status||503,{error:err.status&&err.status<500?err.message:'Unable to apply top-up temporarily. Please retry.'})
  }
}

// POST /api/escrows { action: 'withdraw', amount } — moves money out of
// the wallet to the talent's bank account. Debits the wallet first, in
// its own committed transaction, then calls Paystack; if the transfer
// call itself fails, the debit is refunded rather than left in limbo.
async function handleWithdraw(res, session, body) {
  const amount = Number(body?.amount)
  if (!Number.isFinite(amount) || amount <= 0) {
    return json(res, 400, { error: 'Enter a valid amount to withdraw.' })
  }

  const { rows: userRows } = await query(`SELECT paystack_recipient_code FROM users WHERE id = $1`, [session.sub])
  const recipientCode = userRows[0]?.paystack_recipient_code
  if (!recipientCode) {
    return json(res, 409, { error: 'Add your payout bank account in your profile before withdrawing.' })
  }

  const reference = `withdrawal_${session.sub}_${Date.now()}`

  const client = await getClient()
  try {
    await client.query('BEGIN')
    await debitWallet(client, { userId: session.sub, amount, type: 'withdrawal', reference, status: 'pending' })
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    return json(res, err.status || 500, { error: err.message || 'Could not start withdrawal.' })
  } finally {
    client.release()
  }

  let transfer
  try {
    transfer = await initiateTransfer({
      amountNaira: amount,
      recipientCode,
      reference,
      reason: 'ChombuTar wallet withdrawal',
    })
  } catch (err) {
    console.error('Wallet withdrawal transfer failed:', err)
    const refunded = await refundFailedWithdrawal(session.sub, reference, amount)
    if (refunded) await notifyWithdrawalFailed({ userId: session.sub, amount })
    return json(res, 502, {
      error: refunded
        ? `${err.message || 'Could not initiate the withdrawal.'} Your balance has been refunded.`
        : `${err.message || 'Could not initiate the withdrawal.'} Your refund needs manual reconciliation.`,
    })
  }

  // Same OTP caveat as the old escrow release used to have: 'success'
  // only happens with OTP disabled for API transfers on the Paystack
  // business account. Anything else needs manual finalization in the
  // Paystack dashboard before the talent actually receives the money.
  const payoutStatus = transfer.status === 'success' ? 'success' : 'pending'
  await query(`UPDATE wallet_transactions SET status = $1 WHERE reference = $2`, [payoutStatus, reference])
  const balance = await getWalletBalance(session.sub)
  await notifyWithdrawalStarted({ userId: session.sub, amount, payoutStatus })
  return json(res, 200, { balance, payoutStatus })
}

async function refundFailedWithdrawal(userId, reference, amount) {
  const client = await getClient()
  try {
    await client.query('BEGIN')
    await creditWallet(client, { userId, amount, type: 'refund', reference: `${reference}_refund` })
    await client.query(`UPDATE wallet_transactions SET status = 'failed' WHERE reference = $1`, [reference])
    await client.query('COMMIT')
    return true
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    // If even the refund fails, the debit above already committed — the
    // money isn't lost, just stuck. Needs manual reconciliation.
    console.error('Wallet withdrawal refund failed — needs manual reconciliation:', { userId, reference, amount }, err)
    return false
  } finally {
    client.release()
  }
}

// Handles Paystack charge.success. New payments are wallet top-ups only.
// A legacy escrow_id is accepted solely for cached clients that started a
// checkout before the wallet-only rollout; that charge is posted to the
// wallet ledger first and the escrow is then funded from wallet atomically.
async function handlePaystackWebhook(req,res,signatures){
  const rawBody=await readRawBody(req)
  if(!verifyPaystackSignedWebhook(rawBody,signatures)){
    console.error('Paystack webhook: signature mismatch — rejecting')
    return json(res, 401, { error: 'Invalid signature' })
  }

  let event
  try {
    event = JSON.parse(rawBody.toString('utf8'))
  } catch {
    return json(res, 400, { error: 'Invalid payload' })
  }

  // Non-payment events are acknowledged. The signed charge.success event
  // below is acknowledged only after payment verification and wallet posting
  // succeed, or when a permanent validation mismatch is identified.
  if (event?.event !== 'charge.success') {
    return json(res, 200, { received: true })
  }

  const data = event.data || {}
  const escrowId = data.metadata?.escrow_id
  const isWalletTopup = data.metadata?.wallet_topup === true || data.metadata?.wallet_topup === 'true'
  const walletUserId = data.metadata?.user_id

  if (!escrowId && !(isWalletTopup && walletUserId)) {
    console.error('Paystack webhook: charge.success with no escrow_id/wallet metadata, reference:', data.reference)
    return json(res, 200, { received: true })
  }

  try {
    // Re-verify against Paystack's API rather than trusting the webhook
    // payload's amount/status directly — belt-and-suspenders even though
    // the signature already authenticates the sender.
    const txn = await verifyPaystackTransaction(data.reference)
    if (isWalletTopup) {
      await applyVerifiedTopup({ userId: walletUserId, reference: data.reference, txn })
    } else if (escrowId) {
      await applyVerifiedLegacyBookingCharge({
        escrowId,
        reference: data.reference,
        txn,
      })
    }
  } catch(err){
    console.error('Paystack webhook: failed to apply payment',{
      escrowId,walletUserId,reference:data.reference,retryable:err?.retryable===true,
    },err)
    // An unavailable Paystack verifier, DB outage or unexpected internal
    // error must not return 200: Paystack would consider the event delivered
    // and stop retrying. Permanent amount/owner/currency mismatches remain
    // rejected and logged for manual finance reconciliation.
    const retry=err?.retryable===true||!Number.isInteger(err?.status)||err.status>=500
    if(retry){
      res.setHeader('Retry-After','60')
      return json(res,503,{error:'Temporary payment-processing failure. Please retry delivery.'})
    }
    return json(res,200,{received:true,processed:false})
  }
  return json(res,200,{received:true,processed:true})
}
