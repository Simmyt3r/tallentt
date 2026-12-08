// Escrow state takes precedence over legacy work-status defaults.
export function workStatusForDeal(deal) {
  if (deal.status === 'not_funded') return 'awaiting_funding'
  if (deal.status === 'cancelled') return 'cancelled'
  if (deal.status === 'released') return 'completed'
  if (deal.status === 'refunded') return 'refunded'
  return deal.work_status || 'awaiting_start'
}

export function paymentStatusForDeal(deal) {
  if (!deal?.status || deal.status === 'not_funded' || ['pending', 'accepted', 'rejected', 'withdrawn'].includes(deal.status)) {
    if (deal?.status === 'not_funded' && (deal?.checkout_locked_at || deal?.card_checkout_started)) {
      return 'checkout_pending'
    }
    return 'unfunded'
  }
  if (['secured', 'released', 'refunded', 'cancelled'].includes(deal.status)) {
    return deal.status
  }
  return 'unfunded'
}

export function commercialStatusForDeal(deal) {
  if (!deal) return 'pending_acceptance'
  const appStatus = deal.application_status || null
  if (deal.status === 'cancelled' || ['rejected', 'withdrawn'].includes(appStatus)) {
    return 'cancelled'
  }
  if (deal.status === 'refunded') return 'refunded'
  if (deal.status === 'released') return 'settled'
  if (deal.status === 'secured') return 'funded_sealed'
  const negotiable = deal.price_type === 'range' || Boolean(deal.price_negotiable)
  if (negotiable && !deal.agreed_at) return 'negotiating'
  const isApp = deal.deal_type === 'application' || deal.request_kind === 'application' || Boolean(deal.application_id)
  if (isApp && appStatus && appStatus !== 'accepted') return 'pending_acceptance'
  if (!deal.contacts_unlocked) return 'pending_acceptance'
  return 'sealed'
}

export const WORK_STATUS_LABELS = Object.freeze({
  awaiting_funding: 'Awaiting funding',
  awaiting_start: 'Awaiting start QR',
  in_progress: 'Work in progress',
  submitted: 'Awaiting delivery review',
  revision_requested: 'Revisions requested',
  awaiting_completion: 'Approved: awaiting completion QR',
  disputed: 'Dispute under review',
  completed: 'Completed',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
})

export const PAYMENT_STATUS_LABELS = Object.freeze({
  unfunded: 'Unfunded',
  checkout_pending: 'Checkout in progress',
  secured: 'Funded in escrow',
  released: 'Released to talent',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
})

export const COMMERCIAL_STATUS_LABELS = Object.freeze({
  negotiating: 'Negotiating price',
  pending_acceptance: 'Pending acceptance',
  sealed: 'Commercially sealed',
  funded_sealed: 'Sealed & funded',
  settled: 'Completed & settled',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
})

// Same projection for grouped admin reports; underlying booking rows stay intact.
export const DEAL_WORK_STATUS_SQL = `CASE
  WHEN status = 'not_funded' THEN 'awaiting_funding'
  WHEN status = 'cancelled' THEN 'cancelled'
  WHEN status = 'released' THEN 'completed'
  WHEN status = 'refunded' THEN 'refunded'
  ELSE COALESCE(work_status, 'awaiting_start') END`
