// Credit transaction types must have the same direction on every ledger view.
export const WALLET_CREDIT_TYPES = Object.freeze([
  'topup', 'escrow_start', 'escrow_release', 'refund',
  'wallet_transfer_received', 'billing_refund',
  'live_stake_refund', 'live_prize', 'live_owner_share',
  'live_bet_payout', 'live_bet_refund', 'live_gift_earning', 'live_support_earning',
  'sponsor_payout', 'sponsor_refund',
  'product_earning', 'product_refund', 'product_payout_release',
])

const WALLET_CREDIT_SET = new Set(WALLET_CREDIT_TYPES)

export function isWalletCredit(type) {
  return WALLET_CREDIT_SET.has(String(type || ''))
}

export function walletSign(type) {
  return isWalletCredit(type) ? '+' : '-'
}

export const WALLET_TYPE_LABELS = Object.freeze({
  topup: 'Wallet top-up',
  billing_charge: 'Service charge',
  billing_refund: 'Service charge refund',
  escrow_fund: 'Booking payment',
  escrow_start: 'Work start payment (30%)',
  escrow_release: 'Booking earnings',
  withdrawal: 'Withdrawal',
  refund: 'Withdrawal refund',
  wallet_transfer_sent: 'Transfer sent',
  wallet_transfer_received: 'Transfer received',
  live_support_sent: 'Live support sent',
  live_support_earning: 'Live support earned',
  live_gift_sent: 'Live gift sent',
  live_gift_earning: 'Live gift earned',
  live_prize: 'Stage prize',
  live_stake: 'Stage stake',
  live_stake_refund: 'Stage stake refund',
  live_owner_share: 'Stage host share',
  live_bet: 'Live prediction',
  live_bet_stake: 'Live prediction stake',
  live_bet_payout: 'Prediction payout',
  live_bet_refund: 'Prediction refund',
  live_sponsor_rent: 'Sponsor seat rent',
  live_sponsor_rain: 'Sponsor audience rain',
  sponsor_fund: 'Challenge sponsorship funded',
  sponsor_payout: 'Sponsored challenge payout',
  sponsor_refund: 'Sponsored challenge refund',
  product_purchase: 'Premium content purchase',
  product_subscription: 'Series subscription pass',
  product_earning: 'Product sales earnings',
  product_earning_reversal: 'Product refund reversal',
  product_refund: 'Premium content refund',
  product_payout_release: 'Held product earnings released',
})

export function walletTypeLabel(type, { escrowId = null } = {}) {
  if (type === 'refund' && escrowId) return 'Booking refund'
  return WALLET_TYPE_LABELS[type] || String(type || '—').replace(/_/g, ' ')
}
