import { useCallback, useEffect, useRef, useState } from 'react'
import { FileText, MessageCircle, ShieldAlert, WalletCards } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import {
  COMMERCIAL_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  WORK_STATUS_LABELS,
  commercialStatusForDeal,
  paymentStatusForDeal,
  workStatusForDeal,
} from '../../shared/dealWorkStatus.js'
import { useAuth } from '../context/AuthContext.jsx'
import BookingProgress from '../components/BookingProgress.jsx'
import DealQrCheckpoint from '../components/DealQrCheckpoint.jsx'
import DealAttendancePanel from '../components/DealAttendancePanel.jsx'
import EscrowFundingCard from '../components/EscrowFundingCard.jsx'
import UserIdentity from '../components/UserIdentity.jsx'
import WorkPassEvidence from '../components/WorkPassEvidence.jsx'

function money(value, currency = 'NGN') {
  if (value == null) return '—'
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(Number(value))
  } catch {
    return `₦${Number(value).toLocaleString()}`
  }
}

function nice(value) {
  return String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

const DETAIL_TABS = [
  ['overview', 'Overview'],
  ['agreement', 'Agreement'],
  ['history', 'Chat History'],
]

export default function DealDetails({ dealKind = 'escrow' }) {
  const { dealId } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const returnParams = new URLSearchParams()
  for (const key of ['role', 'tab', 'filter', 'q']) {
    const value = searchParams.get(key)
    if (value) returnParams.set(key, value)
  }
  const backSearch = returnParams.size ? `?${returnParams}` : ''
  const backUrl = `/deals${backSearch}`
  const { user, refreshUser } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [detailSection, setDetailSection] = useState('overview')
  const [cancellationReason, setCancellationReason] = useState('')
  const [cancelOpen, setCancelOpen] = useState(false)
  const requestSequence = useRef(0)

  const load = useCallback(async ({ quiet = false } = {}) => {
    const sequence = ++requestSequence.current
    if (!quiet) setLoading(true)
    try {
      const next = dealKind === 'application'
        ? await api.getApplicationDetail(dealId)
        : await api.getDealDetail(dealId)
      if (sequence !== requestSequence.current) return
      setData(next)
      if (!quiet) setError('')
    } catch (err) {
      if (!quiet && sequence === requestSequence.current) {
        setError(err.message || 'Could not load this deal.')
      }
    } finally {
      if (!quiet && sequence === requestSequence.current) setLoading(false)
    }
  }, [dealId, dealKind])

  useEffect(() => {
    setDetailSection('overview')
    setCancelOpen(false)
    setCancellationReason('')
    void load()
    return () => { ++requestSequence.current }
  }, [load])

  // Reconcile the other participant's checkpoint or submission without hiding
  // an open work form. Version checks still reject stale submissions.
  useEffect(() => {
    if (data?.thread?.status !== 'secured' || busy) return undefined
    let inFlight = false
    async function refresh() {
      if (inFlight || document.hidden) return
      inFlight = true
      try { await load({ quiet: true }) } finally { inFlight = false }
    }
    const timer = setInterval(refresh, 5000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [data?.thread?.status, busy, load])

  async function run(operation) {
    if (busy) return undefined
    setBusy(true)
    setError('')
    try {
      // Only paint a new payment/work state after the authoritative API succeeds.
      const result = await operation()
      if (result?.escrow?.id) {
        if (dealKind === 'application' && !data?.thread?.id) {
          window.dispatchEvent(new CustomEvent('mydeals:changed'))
          void refreshUser()
          navigate(`/deals/${result.escrow.id}${backSearch}`, { replace: true })
          return result
        }
        ++requestSequence.current // Ignore an earlier in-flight detail response.
        setData((current) => current?.thread && String(current.thread.id) === String(result.escrow.id)
          ? { ...current, thread: { ...current.thread, ...result.escrow } }
          : current)
      }
      window.dispatchEvent(new CustomEvent('mydeals:changed'))
      // Wallet and timeline reconciliation are independent of action feedback.
      void refreshUser()
      void load({ quiet: true })
      return result
    } catch (err) {
      setError(err.message || 'Could not update this deal.')
      throw err
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <>
        <h1 className="mb-4 text-[22px] font-black">Deal Details</h1>
        <div className="mx-auto max-w-4xl">
          <div className="h-72 animate-pulse rounded-[22px] border border-black/10 bg-white" />
        </div>
      </>
    )
  }

  if (!data?.thread) {
    return (
      <>
        <h1 className="mb-4 text-[22px] font-black">Deal Details</h1>
        <div className="mx-auto max-w-4xl">
          <div className="rounded-[20px] border border-red-200 bg-red-50 p-5">
            <p className="text-[13px] font-bold text-red-700">{error || 'Deal not found.'}</p>
            <Link to={backUrl} className="mt-3 inline-flex h-9 items-center rounded-full border border-red-300 bg-white px-4 text-[11px] font-black text-red-700">Back to My Deals</Link>
          </div>
        </div>
      </>
    )
  }

  const thread = data.thread
  const isApplicationView = dealKind === 'application'
    || thread.deal_type === 'application'
    || thread.request_kind === 'application'
    || Boolean(thread.application_id)
  const applicationStatus = thread.application_status || (isApplicationView ? thread.status : null)
  const hasEscrowRecord = Boolean(thread.id)
  const negotiable = thread.price_type === 'range' || Boolean(thread.price_negotiable)
  const closed = ['released', 'refunded', 'cancelled', 'rejected', 'withdrawn'].includes(thread.status)
    || ['rejected', 'withdrawn'].includes(applicationStatus)
  const released = Number(thread.start_released_amount || 0)
  const remaining = Math.max(0, Number(thread.amount || 0) - released)
  const fundingBlocked = Boolean(thread.pending_offer) || (negotiable && !thread.agreed_at)
  const applicationActiveInEscrow = isApplicationView && hasEscrowRecord
    && (applicationStatus === 'accepted' || thread.contacts_unlocked || ['secured', 'released', 'refunded'].includes(thread.status))
  const commercialKey = commercialStatusForDeal(thread)
  const paymentKey = paymentStatusForDeal(thread)
  const workKey = workStatusForDeal(thread)
  const commercialLabel = COMMERCIAL_STATUS_LABELS[commercialKey] || nice(commercialKey)
  const paymentLabel = PAYMENT_STATUS_LABELS[paymentKey] || nice(paymentKey)
  const workLabel = isApplicationView && !applicationActiveInEscrow
    ? nice(applicationStatus || thread.status)
    : WORK_STATUS_LABELS[workKey] || nice(workKey)
  const agreementTabStatusLabel = thread.status === 'secured'
    ? 'Funded & active pass'
    : thread.status === 'released'
      ? 'Completed & released (archived)'
      : thread.status === 'refunded'
        ? 'Refunded (archived)'
        : thread.status === 'cancelled'
          ? 'Cancelled before funding'
          : thread.checkout_locked_at
            ? 'Checkout in progress · Funding locked'
            : commercialKey === 'sealed'
              ? 'Commercially sealed · Awaiting funding'
              : commercialKey === 'negotiating'
                ? 'Price negotiation open · Pre-funding'
                : 'Draft / pre-funding'
  const statusDisplay = isApplicationView && !applicationActiveInEscrow
    ? nice(applicationStatus || thread.status)
    : commercialLabel
  const secondaryStatusLabel = workLabel

  return (
    <div className="mx-auto max-w-4xl pb-8">
      <Link to={backUrl} className="mb-3 inline-flex min-h-10 items-center text-[12px] font-bold">‹ Back to My Deals</Link>
      <nav aria-label="Deal transaction sections" className="ct-filter-tabs mb-3 gap-3 border-b-0 whitespace-nowrap sm:gap-4">
        {DETAIL_TABS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={detailSection === id ? 'page' : undefined}
            onClick={() => setDetailSection(id)}
            className="ct-filter-tab min-h-10 px-2 text-[11px] sm:text-[12px]"
          >
            {label}
          </button>
        ))}
      </nav>

      {detailSection === 'agreement' && (
        <section aria-label="Deal agreement" className="space-y-3 border-b border-black/10 bg-white p-5">
          <h2 className="text-[17px] font-black">Agreement</h2>
          {hasEscrowRecord ? (
            <>
              <p className="text-[12px] text-black/60">
                View the platform-generated record for this {isApplicationView ? 'application deal' : 'booking'}. Funded agreements carry a verifiable reference for printing or entry checks; draft records are not gate passes.
              </p>
              <div className="grid gap-2 border-y border-black/10 py-3 text-[12px] sm:grid-cols-3">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-black/40">Hat</p>
                  <p className="mt-0.5 font-bold">{thread.hat_title || 'Deal'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-black/40">Amount</p>
                  <p className="mt-0.5 font-bold">{money(thread.amount, thread.currency)}{thread.pay_unit ? ` /${thread.pay_unit}` : ''}</p>
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-black/40">Agreement status</p>
                  <p className="mt-0.5 font-bold">{agreementTabStatusLabel}</p>
                </div>
              </div>
              <Link
                to={`/deals/${thread.id}/agreement`}
                className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
              >
                <FileText size={17} /> Open agreement
              </Link>
            </>
          ) : (
            <div className="space-y-2 text-[12px] text-black/65">
              <p>
                This {nice(applicationStatus || 'pending').toLowerCase()} application for <strong>{thread.hat_title || 'this Hat'}</strong> does not have an escrow agreement yet.
              </p>
              <p>
                Once the client accepts the application, the platform generates an official Agreement record and unlocks escrow funding.
              </p>
            </div>
          )}
        </section>
      )}

      {detailSection === 'history' && (
        <section aria-label="Deal-specific conversation history" className="space-y-3 bg-white p-5">
          <h2 className="text-[17px] font-black">Chat History</h2>
          <p className="text-[12px] font-semibold">Messages &amp; price negotiation log</p>
          <ol className="divide-y divide-black/10">
            {(data.messages || []).map((message) => (
              <li key={message.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold">
                    {message.sender_id === user?.id ? 'You' : thread.peer?.full_name || thread.peer?.username || 'Other party'}
                    {' · '}
                    {message.kind === 'offer' ? 'Price proposal' : 'Chat message'}
                  </span>
                  <time className="text-black/45">{new Date(message.created_at).toLocaleString()}</time>
                </div>
                <p className="whitespace-pre-wrap break-words text-[12px]">{message.body || '—'}</p>
                {message.kind === 'offer' && (
                  <p className="text-[11px] font-semibold text-[#0A13E6]">
                    {money(message.amount, message.currency || thread.currency)} · {nice(message.offer_status)}
                  </p>
                )}
              </li>
            ))}
          </ol>
          {!(data.messages || []).length && (
            <p className="text-[12px] text-black/55">
              {hasEscrowRecord ? 'No messages or price proposals recorded yet.' : 'Conversation unlocks once the application enters negotiation or is accepted.'}
            </p>
          )}
          <p className="text-[12px]">
            Messages shown in record: {(data.messages || []).length} · Offers: {(data.messages || []).filter((message) => message.kind === 'offer').length}
          </p>
          {data.cancellation && (
            <p className="rounded-xl bg-amber-50 p-3 text-[12px] text-amber-900">
              Cancelled before funding: {data.cancellation.reason} · {new Date(data.cancellation.cancelled_at).toLocaleString()}
            </p>
          )}
          {data.nextCursor && (
            <p className="text-[11px] text-black/55">Older messages are available in the dedicated deal conversation.</p>
          )}
          {hasEscrowRecord && (
            <Link
              to={`/messages?escrow=${thread.id}`}
              className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
            >
              <MessageCircle size={16} /> Open deal chat
            </Link>
          )}
        </section>
      )}

      {detailSection === 'overview' && cancelOpen && hasEscrowRecord && (
        <section aria-label="Cancel Deal" className="space-y-3 bg-white p-5">
          <h2 className="text-[17px] font-black">Cancel deal</h2>
          {thread.status === 'not_funded' && !thread.checkout_locked_at && !thread.card_checkout_started ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault()
                if (!window.confirm('Cancel this unfunded deal? Both parties will retain a permanent cancellation record.')) return
                void run(() => api.cancelUnfundedDeal(thread.id, cancellationReason))
                  .then(() => setCancellationReason('')).catch(() => {})
              }}
            >
              <p className="text-[12px] text-black/60">
                Either party can cancel before escrow funding. The other party is notified and the reason is retained with the deal history.
              </p>
              <label className="block text-[12px] font-bold">
                Cancellation reason
                <textarea
                  required
                  minLength={5}
                  maxLength={500}
                  rows={3}
                  value={cancellationReason}
                  onChange={(event) => setCancellationReason(event.target.value)}
                  className="mt-2 block w-full rounded-xl border border-black/15 p-3 text-[12px]"
                  placeholder="Explain why this deal is being cancelled"
                />
              </label>
              <button
                type="submit"
                disabled={busy || cancellationReason.trim().length < 5}
                className="min-h-11 rounded-full border border-red-300 px-5 text-[12px] font-bold text-red-700 disabled:opacity-40"
              >
                {busy ? 'Cancelling…' : 'Confirm cancellation'}
              </button>
            </form>
          ) : thread.status === 'secured' && thread.work_status !== 'disputed' ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault()
                if (!window.confirm('Open a dispute for this funded deal? A review is needed before any escrow refund or release.')) return
                void run(() => api.bookingAction(thread.id, 'open_dispute', {
                  expected_version: thread.work_version,
                  note: cancellationReason,
                  client_token: crypto.randomUUID(),
                })).then(() => setCancellationReason('')).catch(() => {})
              }}
            >
              <p className="text-[12px] text-black/60">
                This deal is funded. It cannot be cancelled unilaterally. Describe the problem to request ChombuTar dispute review; only unreleased escrow can be considered for a refund.
              </p>
              <label className="block text-[12px] font-bold">
                Reason for requesting cancellation
                <textarea
                  required
                  minLength={5}
                  maxLength={2000}
                  value={cancellationReason}
                  rows={3}
                  onChange={(event) => setCancellationReason(event.target.value)}
                  className="mt-2 block w-full rounded-xl border border-black/15 p-3 text-[12px]"
                />
              </label>
              <button
                type="submit"
                disabled={busy || cancellationReason.trim().length < 5}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-amber-300 px-5 text-[12px] font-bold text-amber-800 disabled:opacity-40"
              >
                <ShieldAlert size={16} /> Request cancellation / Open dispute
              </button>
            </form>
          ) : (
            <p className="text-[12px] text-black/60">
              {thread.status === 'secured'
                ? 'A dispute is already open. Await authorized review.'
                : closed
                  ? 'This deal is already closed and cannot be cancelled again.'
                  : 'Payment or checkout is in progress. Check the payment state before requesting cancellation.'}
            </p>
          )}
        </section>
      )}

      {error && detailSection !== 'overview' && (
        <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-[12px] font-bold text-red-700">{error}</p>
      )}

      {detailSection === 'overview' && (
        <section className="space-y-4" aria-label="Selected deal details">
          <header className="py-3">
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px] font-black uppercase tracking-wider">
              <span className="rounded-full bg-[#F5F3EF] px-2.5 py-0.5 text-black/75">
                {isApplicationView ? 'Application' : 'Booking'}
              </span>
              <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 text-black/60">
                As {thread.is_client ? 'Client' : 'Talent'}
              </span>
              {thread.category && (
                <span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 text-black/60">
                  {thread.category}
                </span>
              )}
            </div>
            <h1 className="mb-3 text-[24px] font-black italic">{thread.hat_title || thread.title || 'Deal'}</h1>
            {!closed && hasEscrowRecord && (
              <button
                type="button"
                aria-expanded={cancelOpen}
                onClick={() => setCancelOpen((value) => !value)}
                className="mb-2 text-[12px] font-bold text-red-700"
              >
                {cancelOpen ? 'Close cancellation' : thread.status === 'secured' ? 'Request cancellation / Open dispute' : 'Cancel Deal'}
              </button>
            )}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="mt-1">
                  <UserIdentity
                    user={{
                      fullName: thread.peer?.full_name,
                      username: thread.peer?.username,
                      avatarUrl: thread.peer?.avatar_url,
                      role: thread.peer?.role,
                      companySuffix: thread.peer?.company_suffix,
                    }}
                    layout="inline"
                  />
                </div>
              </div>
              <span className="rounded-full bg-[#F5F3EF] px-3 py-1.5 text-[10.5px] font-black">{statusDisplay}</span>
            </div>
          </header>

          {error && (
            <div role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">
              {error}
            </div>
          )}

          <div className="grid gap-5">
            <section className="grid grid-cols-2 gap-2 py-1 sm:grid-cols-5 sm:gap-4" aria-label="Deal overview">
              <div className="min-w-0 px-1 py-3 sm:px-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-black/35">
                  {negotiable && !thread.agreed_at ? 'Price range' : 'Agreed amount'}
                </p>
                <p className="mt-1 text-[17px] font-black">
                  {negotiable && !thread.agreed_at && thread.price_min != null && thread.price_max != null
                    ? `${money(thread.price_min, thread.currency)} – ${money(thread.price_max, thread.currency)}${thread.pay_unit ? ` /${thread.pay_unit}` : ''}`
                    : `${money(thread.amount, thread.currency)}${thread.pay_unit ? ` /${thread.pay_unit}` : ''}`}
                </p>
              </div>
              <div className="min-w-0 px-1 py-3 sm:px-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-black/35">Agreement status</p>
                <p className="mt-1 text-[14px] font-black">{commercialLabel}</p>
              </div>
              <div className="min-w-0 px-1 py-3 sm:px-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-black/35">Payment status</p>
                <p className="mt-1 text-[14px] font-black">{paymentLabel}</p>
              </div>
              <div className="min-w-0 px-1 py-3 sm:px-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-black/35">
                  {isApplicationView && !applicationActiveInEscrow ? 'Application status' : 'Work status'}
                </p>
                <p className="mt-1 text-[14px] font-black">{secondaryStatusLabel}</p>
              </div>
              <div className="min-w-0 px-1 py-3 sm:px-2">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-black/35">Your side</p>
                <p className="mt-1 text-[14px] font-black">{thread.is_client ? 'Client' : 'Talent'}</p>
              </div>
            </section>

            {hasEscrowRecord && (negotiable || (data.offers || []).length > 0) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/10 py-3 text-[12px]">
                <span className="font-semibold text-black/75">
                  {thread.agreed_at
                    ? `Price agreed at ${money(thread.amount, thread.currency)}`
                    : closed
                      ? 'Negotiation closed'
                      : thread.pending_offer
                        ? `Pending proposal (${thread.pending_offer.sender_id === user?.id ? 'sent by you' : 'awaiting your response'}): ${money(thread.pending_offer.amount, thread.pending_offer.currency || thread.currency)}`
                        : 'Price negotiation open'}
                </span>
                <Link
                  to={`/negotiations?escrow=${thread.id}`}
                  className="font-bold text-[#0A13E6] underline underline-offset-2"
                >
                  {closed || thread.agreed_at || thread.checkout_locked_at ? 'View negotiation history' : 'Open Negotiation Center'}
                </Link>
              </div>
            )}

            {isApplicationView && (
              <section aria-label="Application overview" className="border-t border-black/10 py-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[14px] font-black">Application details</h2>
                  {thread.application_created_at && (
                    <span className="text-[11px] text-black/50">
                      Applied {new Date(thread.application_created_at).toLocaleDateString()}
                    </span>
                  )}
                </div>
                {thread.application_message && (
                  <p className="whitespace-pre-wrap break-words rounded-xl bg-[#F5F3EF] p-3 text-[12px] text-black/80">
                    {thread.application_message}
                  </p>
                )}
                {fundingBlocked && hasEscrowRecord && (
                  <p className="text-[12px] font-semibold text-amber-800">
                    {thread.pending_offer
                      ? `Pending proposal: ${money(thread.pending_offer.amount, thread.pending_offer.currency || thread.currency)}.`
                      : 'Agree a final price in Negotiation Center before accepting this application.'}
                    <Link to={`/negotiations?escrow=${thread.id}`} className="ml-1.5 underline">
                      Open Negotiation Center
                    </Link>
                  </p>
                )}
                {applicationStatus === 'pending' && (
                  <div className="flex flex-wrap gap-2">
                    {thread.is_client ? (
                      <>
                        <button
                          type="button"
                          disabled={busy || fundingBlocked}
                          onClick={() => {
                            void run(() => api.respondToApplication(thread.hat_id, thread.application_id, 'accepted')).catch(() => {})
                          }}
                          className="min-h-11 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-40"
                        >
                          Accept application
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            void run(() => api.respondToApplication(thread.hat_id, thread.application_id, 'rejected')).catch(() => {})
                          }}
                          className="min-h-11 rounded-full border border-black/15 px-5 text-[12px] font-bold disabled:opacity-40"
                        >
                          Reject application
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          void run(() => api.withdrawApplication(thread.hat_id)).catch(() => {})
                        }}
                        className="min-h-11 rounded-full border border-black/15 px-5 text-[12px] font-bold disabled:opacity-40"
                      >
                        Withdraw application
                      </button>
                    )}
                  </div>
                )}
                {applicationStatus === 'rejected' && thread.is_client && thread.status !== 'secured' && thread.status !== 'released' && (
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void run(() => api.respondToApplication(thread.hat_id, thread.application_id, 'pending')).catch(() => {})
                      }}
                      className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-bold disabled:opacity-40"
                    >
                      Restore application
                    </button>
                  </div>
                )}
              </section>
            )}

            {!isApplicationView && !thread.is_client && thread.status === 'not_funded' && !thread.contacts_unlocked && (
              <section aria-label="Respond to booking request" className="border-t border-black/10 py-4">
                <h2 className="text-[14px] font-black">Booking request</h2>
                <p className="mt-1 text-[12px] text-black/65">
                  Review the requested work before accepting. The client can fund escrow only
                  after acceptance. Do not begin work before funding and the Start QR.
                </p>
                {fundingBlocked && (
                  <p className="mt-2 text-[12px] font-semibold text-amber-800">
                    Agree the current price in Negotiation Center before accepting.
                    <Link to={`/negotiations?escrow=${thread.id}`} className="ml-1 underline">Review proposal</Link>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || fundingBlocked}
                    onClick={() => { void run(() => api.respondToBooking(thread.id, 'accepted')).catch(() => {}) }}
                    className="min-h-11 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-40"
                  >
                    Accept booking
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => { void run(() => api.respondToBooking(thread.id, 'rejected')).catch(() => {}) }}
                    className="min-h-11 rounded-full border border-black/15 px-5 text-[12px] font-bold disabled:opacity-40"
                  >
                    Decline booking
                  </button>
                </div>
              </section>
            )}

            {hasEscrowRecord && ['secured', 'released', 'refunded', 'cancelled'].includes(thread.status) && (
              <BookingProgress
                key={thread.id}
                thread={thread}
                events={data.events || []}
                eventsCursor={data.eventsCursor || null}
                busy={busy}
                run={run}
                showHistory
              />
            )}

            {hasEscrowRecord && thread.status === 'secured' && (
              <section className="border-t border-black/10 pt-4" aria-label="Escrow summary">
                <div className="flex items-center gap-2">
                  <WalletCards size={17} />
                  <h2 className="text-[14px] font-black">Escrow</h2>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="min-w-0 px-1 py-3 sm:px-2">
                    <p className="text-[9px] font-black uppercase text-black/35">Total</p>
                    <p className="mt-1 text-[12px] font-black">{money(thread.amount, thread.currency)}</p>
                  </div>
                  <div className="min-w-0 px-1 py-3 sm:px-2">
                    <p className="text-[9px] font-black uppercase text-black/35">Released</p>
                    <p className="mt-1 text-[12px] font-black">{money(released, thread.currency)}</p>
                  </div>
                  <div className="min-w-0 px-1 py-3 sm:px-2">
                    <p className="text-[9px] font-black uppercase text-black/35">Held</p>
                    <p className="mt-1 text-[12px] font-black">{money(remaining, thread.currency)}</p>
                  </div>
                </div>
                <details className="mt-3 border-t border-black/10 pt-3 text-[12px]">
                  <summary className="cursor-pointer font-bold text-[#0A13E6]">How Escrow Works</summary>
                  <p className="mt-2 text-black/65">
                    The agreed amount is secured before work starts. A verified Start QR releases the initial 30% payment; the remaining escrow is released after delivery approval and the Completion QR. Disputes pause settlement so the authorized process can release or refund funds still held. Service charge is recorded when the deal is sealed.
                  </p>
                </details>
              </section>
            )}

            {hasEscrowRecord && thread.is_client && thread.contacts_unlocked && thread.status === 'not_funded' && (
              <EscrowFundingCard
                amount={thread.amount}
                currency={thread.currency}
                feeEnabled={thread.gig_fee_terms_available === true}
                rateBps={thread.gig_fee_bps}
                isLiveBooking={Boolean(thread.source_stream_id)}
                walletBalance={user?.walletBalance || 0}
                busy={busy}
                returnTo={`/deals/${thread.id}${backSearch || '?role=client'}`}
                blockedByNegotiation={fundingBlocked}
                negotiationUrl={`/negotiations?escrow=${thread.id}`}
                onFund={() => { void run(() => api.fundEscrowWithWallet(thread.id, thread.amount)).catch(() => {}) }}
              />
            )}

            {hasEscrowRecord && !thread.is_client && thread.contacts_unlocked && thread.status === 'not_funded' && (
              <div className="rounded-[16px] border border-amber-200 bg-amber-50 p-4">
                <p className="text-[11px] font-black text-amber-900">Waiting for client funding</p>
                <p className="mt-1 text-[10.5px] leading-relaxed text-amber-900/70">
                  The agreed amount has not entered escrow yet. Work should begin only after funding and the Start QR checkpoint.
                </p>
              </div>
            )}

            {hasEscrowRecord && thread.status === 'secured' && ['awaiting_start', 'awaiting_completion'].includes(thread.work_status) && (
              <DealQrCheckpoint
                booking={thread}
                role={thread.is_client ? 'client' : 'talent'}
                onComplete={(result) => run(() => Promise.resolve(result))}
              />
            )}

            {hasEscrowRecord && ['secured', 'released', 'refunded', 'cancelled'].includes(thread.status) && (
              <DealAttendancePanel escrowId={thread.id} closed={closed} />
            )}

            {hasEscrowRecord && <WorkPassEvidence thread={thread} />}

            {thread.contacts_unlocked && (thread.peer?.email || thread.peer?.phone) && (
              <section className="border-t border-black/10 pt-4" aria-label="Unlocked contact">
                <p className="text-[9px] font-black uppercase tracking-[0.1em] text-black/35">Unlocked contact</p>
                {thread.peer?.email && <p className="mt-1 break-all text-[12px] font-semibold">{thread.peer.email}</p>}
                {thread.peer?.phone && <p className="mt-1 text-[12px] font-semibold">{thread.peer.phone}</p>}
              </section>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
