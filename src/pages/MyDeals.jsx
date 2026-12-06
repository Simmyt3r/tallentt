import { useCallback, useEffect, useRef, useState } from 'react'
import { CheckCheck, ChevronRight, Handshake, History, LayoutGrid, List, Undo2 } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { connectMyDealsRealtime } from '../lib/myDealsRealtime.js'
import {
  COMMERCIAL_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  WORK_STATUS_LABELS,
  commercialStatusForDeal,
  paymentStatusForDeal,
  workStatusForDeal,
} from '../../shared/dealWorkStatus.js'
import DiscoverySearch from '../components/DiscoverySearch.jsx'

const DEAL_FILTERS = [
  ['all', 'All'],
  ['booking', 'Booking'],
  ['application', 'Application'],
  ['negotiating', 'Negotiating'],
  ['sealed', 'Sealed'],
  ['unread', 'Unread'],
  ['cancelled', 'Cancelled'],
]

const VALID_FILTERS = new Set(DEAL_FILTERS.map(([key]) => key))
const LEGACY_TABS = new Set(['incoming', 'outgoing', 'active', 'history'])

function money(value, currency = 'NGN') {
  if (value == null) return '—'
  try {
    return new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value))
  } catch {
    return `₦${Number(value).toLocaleString()}`
  }
}

function niceStatus(value) {
  return String(value || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function peerFor(item) {
  const side = item.my_side || (item.owner_id && item.applicant_id ? (item.owner_id === item.client_id ? 'client' : 'talent') : 'talent')
  const isClientSide = side === 'client'
  const prefix = isClientSide ? 'talent' : 'client'
  const altPrefix = isClientSide ? 'applicant' : 'owner'
  return {
    isClientSide,
    username: item[`${prefix}_username`] || item[`${altPrefix}_username`],
    name: item[`${prefix}_full_name`] || item[`${altPrefix}_full_name`],
    avatar: item[`${prefix}_avatar`] || item[`${altPrefix}_avatar`],
    lga: item[`${prefix}_lga`] || item[`${altPrefix}_lga`] || item.hat_lga,
    label: isClientSide ? 'To' : 'From',
  }
}

function Skeletons() {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[0, 1, 2, 3].map((n) => (
        <div key={n} className="h-[190px] animate-pulse rounded-2xl bg-white p-4">
          <div className="h-12 w-12 rounded-[13px] bg-black/[0.06]" />
          <div className="mt-3 h-4 w-1/2 rounded bg-black/[0.08]" />
          <div className="mt-2 h-3 w-2/3 rounded bg-black/[0.05]" />
        </div>
      ))}
    </div>
  )
}

export default function MyDeals() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()

  const rawFilter = params.get('filter')
  const legacyTab = !rawFilter && LEGACY_TABS.has(params.get('tab')) ? params.get('tab') : null
  const legacyRole = !rawFilter && legacyTab && ['talent', 'client'].includes(params.get('role')) ? params.get('role') : null
  const activeFilter = VALID_FILTERS.has(rawFilter) ? rawFilter : 'all'
  const searchQuery = params.get('q') || ''

  const [searchInput, setSearchInput] = useState(searchQuery)
  const [items, setItems] = useState([])
  const [expandedApplication, setExpandedApplication] = useState(null)
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem('chombutar_deals_view') === 'list' ? 'list' : 'grid' } catch { return 'grid' }
  })
  useEffect(() => {
    try { localStorage.setItem('chombutar_deals_view', viewMode) } catch {}
  }, [viewMode])

  const [counts, setCounts] = useState({
    all: 0,
    booking: 0,
    application: 0,
    negotiating: 0,
    sealed: 0,
    unread: 0,
    cancelled: 0,
  })
  const [nextCursor, setNextCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [paging, setPaging] = useState(false)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [toast, setToast] = useState(null)
  const undoTimer = useRef(null)

  const viewKey = `${user?.id || ''}:${legacyRole || 'all'}:${legacyTab || ''}:${activeFilter}:${searchQuery}`
  const currentViewRef = useRef(viewKey)
  currentViewRef.current = viewKey
  const requestSequence = useRef(0)

  useEffect(() => {
    setSearchInput(searchQuery)
  }, [searchQuery])

  const setFilter = useCallback((nextFilter) => {
    const next = new URLSearchParams()
    next.set('filter', nextFilter)
    if (searchInput.trim()) next.set('q', searchInput.trim())
    setParams(next, { replace: false })
  }, [searchInput, setParams])

  // Debounce server-side search updates cleanly into URL params.
  useEffect(() => {
    const trimmed = searchInput.trim()
    if (trimmed === searchQuery.trim()) return undefined
    const timer = setTimeout(() => {
      const next = new URLSearchParams(params)
      if (trimmed) next.set('q', trimmed)
      else next.delete('q')
      if (!next.has('filter') && !next.has('tab')) next.set('filter', 'all')
      setParams(next, { replace: true })
    }, 220)
    return () => clearTimeout(timer)
  }, [params, searchInput, searchQuery, setParams])

  const load = useCallback(async ({ quiet = false } = {}) => {
    const sequence = ++requestSequence.current
    const requestedView = viewKey
    if (!quiet) setLoading(true)
    try {
      const data = await api.getMyDealsPage({
        filter: legacyTab ? null : activeFilter,
        search: searchQuery,
        role: legacyRole || 'all',
        tab: legacyTab,
      })
      if (sequence !== requestSequence.current || currentViewRef.current !== requestedView) return
      setItems(data.items || [])
      setCounts(data.counts || {})
      setNextCursor(data.nextCursor || null)
      setError('')
    } catch (err) {
      if (sequence === requestSequence.current && currentViewRef.current === requestedView) {
        setError(err.message || 'Could not load your deals.')
      }
    } finally {
      if (sequence === requestSequence.current && currentViewRef.current === requestedView) {
        setLoading(false)
      }
    }
  }, [activeFilter, legacyRole, legacyTab, searchQuery, viewKey])

  useEffect(() => {
    setPaging(false)
    load()
    return () => { requestSequence.current += 1 }
  }, [load])

  useEffect(() => () => clearTimeout(undoTimer.current), [])

  useEffect(() => {
    if (!user?.id) return undefined
    const connection = connectMyDealsRealtime(user.id, { onChange: () => load({ quiet: true }) })
    return () => connection.close()
  }, [load, user?.id])

  async function loadOlder() {
    if (!nextCursor || paging) return
    const requestedView = viewKey
    const sequence = requestSequence.current
    setPaging(true)
    try {
      const data = await api.getMyDealsPage({
        filter: legacyTab ? null : activeFilter,
        search: searchQuery,
        role: legacyRole || 'all',
        tab: legacyTab,
        before: nextCursor,
      })
      if (sequence !== requestSequence.current || currentViewRef.current !== requestedView) return
      setItems((current) => {
        const seen = new Set(current.map((item) => `${item.deal_kind || (item.id ? 'escrow' : 'application')}:${item.deal_id || item.id || item.application_id}`))
        return [...current, ...(data.items || []).filter((item) => !seen.has(`${item.deal_kind || (item.id ? 'escrow' : 'application')}:${item.deal_id || item.id || item.application_id}`))]
      })
      setCounts(data.counts || counts)
      setNextCursor(data.nextCursor || null)
    } catch (err) {
      if (sequence === requestSequence.current && currentViewRef.current === requestedView) {
        setError(err.message || 'Could not load older deals.')
      }
    } finally {
      if (currentViewRef.current === requestedView) setPaging(false)
    }
  }

  function notifyLocalChange() {
    window.dispatchEvent(new CustomEvent('mydeals:changed'))
  }

  function armUndo(message, undo) {
    clearTimeout(undoTimer.current)
    setToast({ message, undo })
    undoTimer.current = setTimeout(() => setToast(null), 7000)
  }

  function confirmListChange(item, requestedView = viewKey) {
    if (currentViewRef.current !== requestedView) return
    const isApplication = Boolean(item.application_id) && !item.id
    const id = isApplication ? item.application_id : item.id
    ++requestSequence.current
    setItems((current) => current.filter((entry) => (entry.deal_id || entry.id || entry.application_id) !== id))
    setError('')
    void load({ quiet: true })
  }

  async function respond(item, status) {
    const isApplication = Boolean(item.application_id) && !item.id
    const id = isApplication ? item.application_id : item.id
    const requestedView = viewKey
    setBusyId(id)
    setError('')
    try {
      if (isApplication) await api.respondToApplication(item.hat_id, item.application_id, status)
      else await api.respondToBooking(item.id, status)
      confirmListChange(item, requestedView)
      notifyLocalChange()
      if (status === 'rejected') {
        armUndo('Deal rejected.', async () => {
          setToast(null)
          setBusyId(id)
          try {
            if (isApplication) await api.respondToApplication(item.hat_id, item.application_id, 'pending')
            else await api.respondToBooking(item.id, 'pending')
            void load({ quiet: true })
            notifyLocalChange()
          } catch (err) {
            setError(err.message || 'Could not restore this deal.')
          } finally {
            setBusyId(null)
          }
        })
      }
    } catch (err) {
      setError(err.message || 'Could not update this deal.')
    } finally {
      setBusyId(null)
    }
  }

  async function withdrawApplication(item) {
    const requestedView = viewKey
    setBusyId(item.application_id)
    setError('')
    try {
      await api.withdrawApplication(item.hat_id)
      confirmListChange(item, requestedView)
      notifyLocalChange()
    } catch (err) {
      setError(err.message || 'Could not withdraw this application.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleMarkRead(item) {
    const dealKind = item.deal_kind || (item.id ? 'escrow' : 'application')
    const dealId = item.deal_id || item.id || item.application_id
    setBusyId(dealId)
    setError('')
    try {
      await api.markDealRead(dealKind, dealId)
      setItems((current) => {
        const next = current.map((entry) =>
          (entry.deal_id || entry.id || entry.application_id) === dealId && (entry.deal_kind || (entry.id ? 'escrow' : 'application')) === dealKind
            ? { ...entry, is_unread: false }
            : entry,
        )
        return activeFilter === 'unread' && !legacyTab ? next.filter((entry) => entry.is_unread) : next
      })
      setCounts((current) => ({ ...current, unread: Math.max(0, Number(current.unread || 0) - 1) }))
      notifyLocalChange()
    } catch (err) {
      setError(err.message || 'Could not update read status.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleMarkAllRead() {
    setError('')
    try {
      await api.markAllDealsRead()
      setItems((current) => {
        const next = current.map((entry) => ({ ...entry, is_unread: false }))
        return activeFilter === 'unread' && !legacyTab ? [] : next
      })
      setCounts((current) => ({ ...current, unread: 0 }))
      notifyLocalChange()
    } catch (err) {
      setError(err.message || 'Could not mark all deals as read.')
    }
  }

  const returnQuery = new URLSearchParams()
  if (legacyTab) {
    if (legacyRole) returnQuery.set('role', legacyRole)
    returnQuery.set('tab', legacyTab)
  } else {
    returnQuery.set('filter', activeFilter)
  }
  if (searchQuery.trim()) returnQuery.set('q', searchQuery.trim())
  const detailQuery = returnQuery.toString() ? `?${returnQuery.toString()}` : ''

  const emptyMessage = searchQuery.trim()
    ? 'No deals match your search.'
    : activeFilter === 'unread'
      ? 'No unread deals right now.'
      : activeFilter === 'negotiating'
        ? 'No deals currently in negotiation.'
        : activeFilter === 'sealed'
          ? 'No sealed deals yet.'
          : activeFilter === 'cancelled'
            ? 'No cancelled deals.'
            : activeFilter === 'application'
              ? 'No applications yet.'
              : activeFilter === 'booking'
                ? 'No bookings yet.'
                : 'No deals yet.'

  return (
    <div className="mx-auto max-w-6xl pb-8">
      <header className="sticky top-14 md:top-16 z-20 -mx-4 mb-3 flex min-h-[70px] flex-wrap items-center gap-3 border-b border-black/10 bg-[#F7F3EB]/95 px-4 py-3 backdrop-blur-lg md:-mx-6 md:px-6 lg:-mx-8 lg:px-8">
        <h1 className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[18px] font-black tracking-tight sm:text-[21px]">
          <Handshake size={21} aria-hidden="true" className="hidden sm:block" /> My Deals
        </h1>
        <DiscoverySearch id="my-deals-search"
          value={searchInput}
          onChange={setSearchInput}
          label="Search My Deals"
          placeholder="Search My Deals…"
          className="ml-auto min-w-[10rem] max-w-[340px] flex-[1_1_12rem]"
        />
      </header>

      <div
        className="md:sticky md:top-[134px] z-10 -mx-4 mb-3 flex items-center justify-between gap-2 bg-[#F7F3EB]/95 px-4 py-2 backdrop-blur-lg md:-mx-6 md:px-6 lg:-mx-8 lg:px-8"
        aria-label="My Deals display controls"
      >
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-black/55">
            One unified inbox for all your Talent and Client deals.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {Number(counts.unread || 0) > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-full border border-black/15 bg-white px-3 text-[11px] font-bold hover:border-black"
            >
              <CheckCheck size={14} aria-hidden="true" /> Mark all read
            </button>
          )}
          <nav aria-label="My Deals view" className="ct-filter-tabs shrink-0 gap-0.5 border-b-0">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              className="ct-filter-tab min-h-9 px-2"
            >
              <LayoutGrid size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="List view"
              aria-pressed={viewMode === 'list'}
              className="ct-filter-tab min-h-9 px-2"
            >
              <List size={15} aria-hidden="true" />
            </button>
          </nav>
        </div>
      </div>

      <section className="space-y-3" aria-label="My Deals">
        <div className="ct-filter-tabs gap-3 border-b-0 sm:gap-4" aria-label="Deal status filters">
          {DEAL_FILTERS.map(([value, label]) => (
            <button
              type="button"
              key={value}
              onClick={() => setFilter(value)}
              aria-pressed={!legacyTab && activeFilter === value}
              className="ct-filter-tab min-h-9"
            >
              {label} ({Number(counts[value] || 0)})
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="mt-4 rounded-[14px] border border-red-200 bg-red-50 px-4 py-3 text-[12px] font-semibold text-red-700">
            {error}
          </div>
        )}

        <div className="mt-4">
          {loading ? (
            <Skeletons />
          ) : items.length === 0 ? (
            <div className="grid min-h-[240px] place-items-center px-6 text-center">
              <div>
                {activeFilter === 'cancelled'
                  ? <History size={30} className="mx-auto mb-3 text-black/25" />
                  : <Handshake size={30} className="mx-auto mb-3 text-black/25" />}
                <p className="text-[13px] font-bold text-black/50">{emptyMessage}</p>
              </div>
            </div>
          ) : (
            <div
              aria-label={viewMode === 'grid' ? 'Deals grid' : 'Deals list'}
              className={viewMode === 'grid' ? 'grid gap-3 md:grid-cols-2' : 'flex flex-col gap-2'}
            >
              {items.map((item) => {
                const isEscrow = Boolean(item.id)
                const isStandaloneApplication = !isEscrow && Boolean(item.application_id)
                const dealKind = item.deal_kind || (isEscrow ? 'escrow' : 'application')
                const dealId = item.deal_id || item.id || item.application_id
                const isApplicationDeal = item.deal_type === 'application' || item.request_kind === 'application' || isStandaloneApplication
                const peer = peerFor(item)
                const negotiable = item.price_type === 'range' || Boolean(item.price_negotiable)
                const isCancelled = Boolean(item.is_cancelled) || ['cancelled', 'refunded'].includes(item.status) || ['rejected', 'withdrawn'].includes(item.application_status)
                const unresolvedRange = !isCancelled && negotiable && !item.agreed_at
                const currency = item.deal_currency || item.currency || 'NGN'
                const amount = isStandaloneApplication ? item.agreed_amount ?? item.amount : item.amount
                const displayStatus = isStandaloneApplication
                  ? item.status
                  : item.status === 'not_funded'
                    ? (item.request_state || 'pending')
                    : item.status
                const commercialLabel = COMMERCIAL_STATUS_LABELS[commercialStatusForDeal(item)] || niceStatus(displayStatus)
                const paymentLabel = PAYMENT_STATUS_LABELS[paymentStatusForDeal(item)] || niceStatus(item.status)
                const workLabel = WORK_STATUS_LABELS[workStatusForDeal(item)] || niceStatus(workStatusForDeal(item))
                const detailHref = isEscrow
                  ? `/deals/${item.id}${detailQuery}`
                  : `/deals/application/${item.application_id}${detailQuery}`

                return (
                  <article
                    key={`${dealKind}-${dealId}`}
                    className={`min-w-0 overflow-hidden rounded-2xl border bg-white p-4 transition-colors ${
                      item.is_unread ? 'border-[#0A13E6]/40 ring-1 ring-[#0A13E6]/15' : 'border-black/10'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[10px] font-black uppercase tracking-wider">
                          <span className="rounded-full bg-[#F5F3EF] px-2 py-0.5 text-black/75">
                            {isApplicationDeal ? 'Application' : 'Booking'}
                          </span>
                          <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-black/60">
                            As {peer.isClientSide ? 'Client' : 'Talent'}
                          </span>
                          {item.is_unread && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#0A13E6]/10 px-2 py-0.5 text-[#0A13E6]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#0A13E6]" aria-hidden="true" />
                              Unread
                            </span>
                          )}
                        </div>
                        <p className="truncate text-[14px] font-black">{item.hat_title || 'Deal'}</p>
                        <p className="mt-0.5 truncate text-[12px] font-semibold text-black/55">
                          {peer.label}: {peer.name || (peer.username ? `^${peer.username}` : 'ChombuTar user')}
                        </p>
                      </div>

                      <span className="shrink-0 rounded-full bg-[#F5F3EF] px-2.5 py-1 text-[10.5px] font-black text-black/80">
                        {niceStatus(displayStatus)}
                      </span>
                    </div>

                    <div className="mt-3 space-y-1 text-[12px]">
                      {unresolvedRange ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-amber-800">
                            {item.pending_offer_amount != null
                              ? `Proposal: ${money(item.pending_offer_amount, currency)}`
                              : 'Price negotiation not completed'}
                          </p>
                          {(item.id || item.negotiation_escrow_id) && (
                            <Link
                              to={`/negotiations?escrow=${item.id || item.negotiation_escrow_id}`}
                              className="text-[11px] font-bold text-[#0A13E6] underline underline-offset-2"
                            >
                              Negotiate
                            </Link>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-0.5">
                          <p className="font-bold text-black/80">
                            {amount != null ? `${money(amount, currency)}${item.pay_unit ? ` /${item.pay_unit}` : ''}` : 'Price pending'}
                            {item.agreed_at && (
                              <span className="ml-2 text-[11px] font-medium text-black/50">
                                · Agreed at {new Date(item.agreed_at).toLocaleDateString()}
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-black/55">
                            {isEscrow
                              ? `${commercialLabel} · ${paymentLabel}${item.status === 'secured' ? ` · ${workLabel}` : ''}`
                              : `${commercialLabel} · ${paymentLabel}`}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {item.is_unread && (
                          <button
                            type="button"
                            disabled={busyId === dealId}
                            onClick={() => handleMarkRead(item)}
                            className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3 text-[11px] font-bold text-black/70 hover:border-black disabled:opacity-50"
                          >
                            Mark read
                          </button>
                        )}
                        {isStandaloneApplication && item.status === 'pending' && (
                          <button
                            type="button"
                            onClick={() => setExpandedApplication((x) => (x === dealId ? null : dealId))}
                            aria-expanded={expandedApplication === dealId}
                            className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3 text-[11px] font-bold text-black/70"
                          >
                            Quick actions
                          </button>
                        )}
                      </div>

                      <Link
                        to={detailHref}
                        className="ml-auto inline-flex min-h-9 items-center gap-1 rounded-full px-3 text-[12px] font-bold text-[#0A13E6] hover:bg-[#0A13E6]/[0.06]"
                      >
                        View details <ChevronRight size={15} aria-hidden="true" />
                      </Link>
                    </div>

                    {isStandaloneApplication && expandedApplication === dealId && (
                      <div className="mt-3 space-y-2 border-t border-black/10 pt-3" aria-label="Application details">
                        <p className="text-[12px] font-semibold">Application status: {niceStatus(item.status)}</p>
                        {item.message && <p className="text-[12px] text-black/65">{item.message}</p>}
                        <div className="flex flex-wrap gap-2">
                          {peer.isClientSide && item.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === dealId || unresolvedRange}
                                onClick={() => respond(item, 'accepted')}
                                className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-semibold text-white disabled:opacity-50"
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                disabled={busyId === dealId}
                                onClick={() => respond(item, 'rejected')}
                                className="min-h-9 rounded-full border border-black/10 px-4 text-[12px] font-semibold disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {!peer.isClientSide && item.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busyId === dealId}
                              onClick={() => withdrawApplication(item)}
                              className="min-h-9 rounded-full border border-black/10 px-4 text-[12px] font-semibold disabled:opacity-50"
                            >
                              Withdraw application
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {nextCursor && (
            <div className="mt-5 text-center">
              <button
                type="button"
                disabled={paging}
                onClick={loadOlder}
                className="h-10 rounded-full border-[1.5px] border-black bg-white px-5 text-[11px] font-black disabled:opacity-50"
              >
                {paging ? 'Loading…' : 'Load older'}
              </button>
            </div>
          )}
        </div>
      </section>

      {toast && (
        <div className="fixed bottom-20 left-1/2 z-[60] flex w-[min(92vw,420px)] -translate-x-1/2 items-center justify-between gap-4 rounded-[14px] bg-black px-4 py-3 text-white shadow-xl sm:bottom-7">
          <p className="text-[12px] font-bold">{toast.message}</p>
          <button type="button" onClick={toast.undo} className="inline-flex items-center gap-1.5 text-[12px] font-black underline underline-offset-4">
            <Undo2 size={14} />Undo
          </button>
        </div>
      )}
    </div>
  )
}
