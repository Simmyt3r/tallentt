import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, MessageCircle, RefreshCw } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { NegotiationPanel, NegotiationHistory } from '../components/NegotiationPanel.jsx'
import NegotiationParties from '../components/NegotiationParties.jsx'
import CompactPageHeader from '../components/CompactPageHeader.jsx'

const tabs = ['Action needed', 'Ongoing', 'Completed']
const money = (amount, currency = 'NGN') => new Intl.NumberFormat('en-NG', {
  style: 'currency', currency: currency || 'NGN', maximumFractionDigits: 0,
}).format(Number(amount || 0))

function category(item, userId) {
  if (
    item.agreed_at
    || ['cancelled', 'refunded', 'released'].includes(item.status)
    || ['accepted', 'rejected', 'withdrawn'].includes(item.application_status)
    || item.checkout_locked_at
  ) return 'Completed'
  if (!item.pending_offer_id || item.pending_offer_sender_id !== userId) return 'Action needed'
  return 'Ongoing'
}

export default function Negotiations() {
  const { user } = useAuth()
  const { escrowId: routeEscrowId } = useParams()
  const [params, setParams] = useSearchParams()
  const selected = routeEscrowId || params.get('escrow') || params.get('deal')
  const explicitTab = params.get('tab')
  const [items, setItems] = useState([])
  const selectedItem = selected ? items.find((item) => item.id === selected) : null
  const activeTab = tabs.includes(explicitTab)
    ? explicitTab
    : (selectedItem ? category(selectedItem, user.id) : 'Action needed')
  const [cursor, setCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [paging, setPaging] = useState(false)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [search, setSearch] = useState('')
  const cursorInitialized = useRef(false)

  useEffect(() => {
    let cancelled = false
    let timer
    const load = async () => {
      try {
        const result = await api.getNegotiations()
        if (cancelled) return
        setItems((previous) => [...result.negotiations, ...previous.filter((item) => !result.negotiations.some((fresh) => fresh.id === item.id))])
        if (!cursorInitialized.current) {
          setCursor(result.nextCursor)
          cursorInitialized.current = true
        }
        setError('')
      } catch (err) {
        if (!cancelled) setError(err.message)
      } finally {
        if (!cancelled) {
          setLoading(false)
          timer = setTimeout(load, 15000)
        }
      }
    }
    load()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [refresh])

  const updateSelection = (id, tab = activeTab) => {
    const next = new URLSearchParams()
    if (tab !== 'Action needed') next.set('tab', tab)
    if (id) next.set('escrow', id)
    setParams(next)
  }

  const searchTerm = search.trim().toLowerCase()
  const visible = items.filter((item) => category(item, user.id) === activeTab &&
    [item.hat_title, item.peer_full_name, item.peer_username, item.peer?.full_name, item.peer?.username, item.id].some((value) => String(value ?? '').toLowerCase().includes(searchTerm)))
  return (
    <main className="max-w-5xl mx-auto space-y-4 pb-8">
      <CompactPageHeader title="Negotiation Center" searchValue={search} onSearchChange={setSearch}
        inlineSearch searchPlaceholder="Search negotiations…" searchLabel="Search negotiations by Hat or participant"/>
      <div className="flex justify-end">
        <Link to="/messages" className="inline-flex min-h-9 items-center gap-1.5 px-2 text-[11px] font-black text-[#0A13E6] hover:underline">
          <MessageCircle size={14}/> Deals Chat
        </Link>
      </div>
      <div className={selected ? 'hidden md:flex ct-filter-tabs border-b-0' : 'ct-filter-tabs border-b-0'} role="tablist" aria-label="Negotiation status">
        {tabs.map((tab) => {
          const count = items.filter((item) => category(item, user.id) === tab).length
          return (
            <button key={tab} type="button" role="tab" aria-selected={activeTab === tab}
              onClick={() => updateSelection(null, tab)}
              className="ct-filter-tab text-[11px] sm:text-xs">
              {tab} <span className="opacity-65">{count}</span>
            </button>
          )
        })}
        </div>
      {error && <div role="alert" className="bg-red-50 p-3 text-xs text-red-700 flex justify-between gap-2">{error}<button type="button" onClick={() => setRefresh((v) => v + 1)} aria-label="Retry"><RefreshCw size={16} /></button></div>}
      <div className="grid gap-3 md:grid-cols-[minmax(240px,350px)_minmax(0,1fr)] md:min-h-[520px]">
        <div className={`${selected ? 'hidden md:block' : ''} min-w-0 bg-white`}>
          {loading && <p className="p-5 text-sm text-black/55">Loading negotiations…</p>}
          {!loading && !visible.length && <p className="p-5 text-sm text-black/55">No negotiations in {activeTab.toLowerCase()}.</p>}
          <ul className="space-y-1">
            {visible.map((item) => (
              <li key={item.id}>
                <button type="button" aria-current={selected === item.id ? 'page' : undefined}
                  onClick={() => updateSelection(item.id)}
                  className={`w-full text-left p-4 hover:bg-black/5 ${selected === item.id ? 'bg-[#0A13E6]/5' : ''}`}>
                  <p className="text-[13px] font-black truncate">{item.hat_title}</p>
                  <p className="text-[11px] text-black/55 truncate">With {item.peer_full_name || item.peer_username || 'ChombuTar user'}</p>
                  <p className="mt-1 text-[11px] font-semibold text-[#0A13E6]">
                    {activeTab === 'Completed'
                      ? item.agreed_at
                        ? `Negotiation history • Agreed ${money(item.amount, item.currency)}`
                        : 'Negotiation history • Closed without agreement'
                      : item.pending_offer_id
                        ? `${item.pending_offer_sender_id === user.id ? 'Waiting for response' : 'Respond to'} ${money(item.pending_offer_amount, item.currency)}`
                        : 'Make a proposal'}
                  </p>
                </button>
              </li>
            ))}
          </ul>
          {cursor && <button type="button" disabled={paging} onClick={async () => {
            setPaging(true)
            try {
              const result = await api.getNegotiations(cursor)
              setItems((previous) => [...previous, ...result.negotiations.filter((item) => !previous.some((old) => old.id === item.id))])
              setCursor(result.nextCursor)
            } catch (err) { setError(err.message) } finally { setPaging(false) }
          }} className="m-3 px-4 py-2 text-xs font-bold text-[#0A13E6] hover:underline disabled:opacity-50">{paging ? 'Loading…' : 'Load more'}</button>}
        </div>
        {selected ? (
          <NegotiationDetail
            key={selected}
            id={selected}
            user={user}
            onBack={() => updateSelection(null)}
            onUpdated={() => setRefresh((v) => v + 1)}
          />
        ) : (
          <div className="hidden md:grid place-items-center bg-white p-8 text-sm text-black/45">Select a negotiation to review the offer.</div>
        )}
      </div>
    </main>
  )
}

function NegotiationDetail({ id, user, onBack, onUpdated }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [offerMode, setOfferMode] = useState(false)
  const [baseId, setBaseId] = useState(null)
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [offerError, setOfferError] = useState('')
  const [older, setOlder] = useState([])
  const [cursor, setCursor] = useState(null)
  const token = useRef(null)
  const load = useCallback(async () => {
    const result = await api.getMessages(id)
    setData(result)
    setCursor(result.nextCursor)
    setLoading(false)
    await api.messageAction({ action: 'read_offers', escrow_id: id })
  }, [id])

  useEffect(() => {
    let cancelled = false
    let timer
    const poll = async () => {
      try { if (!document.hidden && !cancelled) await load() }
      catch (err) { if (!cancelled) { setError(err.message); setLoading(false) } }
      finally { if (!cancelled) timer = setTimeout(poll, 10000) }
    }
    poll()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [load])

  const thread = data?.thread
  const offers = data?.offers || [...older, ...(data?.messages || [])].filter((message) => message.kind === 'offer')
  const pending = thread?.pending_offer
  const dealClosedOrSealed = Boolean(
    thread?.agreed_at
    || thread?.checkout_locked_at
    || ['cancelled', 'refunded', 'released'].includes(thread?.status)
    || ['accepted', 'rejected', 'withdrawn'].includes(thread?.application_status),
  )
  const openOffer = (expectedId = null) => {
    setBaseId(expectedId)
    setAmount(String(pending?.amount || thread.amount || thread.price_min || ''))
    setNote('')
    setOfferError('')
    setOfferMode(true)
  }
  const act = async (body, onSuccess) => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await api.messageAction({ ...body, escrow_id: id })
      onSuccess?.()
      await load()
      onUpdated()
    } catch (err) { setError(err.message); if (body.action === 'make_offer') setOfferError(err.message) }
    finally { setBusy(false) }
  }
  const submitOffer = async (event) => {
    event.preventDefault()
    const value = Number(amount)
    const hasMin = thread.price_type === 'range' && thread.price_min != null && Number.isFinite(Number(thread.price_min))
    const hasMax = thread.price_type === 'range' && thread.price_max != null && Number.isFinite(Number(thread.price_max))
    if (!Number.isSafeInteger(value) || value <= 0 ||
        (hasMin && value < Number(thread.price_min)) ||
        (hasMax && value > Number(thread.price_max))) {
      setOfferError(thread.price_type === 'range'
        ? 'Enter a whole-number amount within the listed range.'
        : 'Enter a valid whole-number amount.')
      return
    }
    const payload = { action: 'make_offer', amount: value, body: note.trim(), expected_offer_id: baseId }
    const fingerprint = JSON.stringify(payload)
    if (token.current?.fingerprint !== fingerprint) token.current = { fingerprint, value: crypto.randomUUID() }
    await act({ ...payload, client_token: token.current.value }, () => {
      token.current = null
      setOfferMode(false)
    })
  }

  return (
    <section className="min-w-0 space-y-4 bg-white p-3 sm:p-5" aria-label="Negotiation details">
      <button type="button" onClick={onBack} className="md:hidden inline-flex items-center gap-1 text-xs font-bold"><ArrowLeft size={16} /> Back to negotiations</button>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-xs text-red-700">{error}</p>}
      {loading && <p className="text-sm text-black/55">Loading negotiation…</p>}
      {thread && <>
        <header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-black">{thread.hat_title}</h2>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold text-[#0A13E6]">
              <Link to={`/deals/${thread.id}`} className="hover:underline">View deal</Link>
              <Link to={`/messages?escrow=${thread.id}`} className="hover:underline">Deal chat</Link>
            </div>
          </div>
          <p className="text-xs text-black/50">Client and Talent</p>
          <NegotiationParties borderless currentUser={user} peer={thread.peer} currentRole={thread.is_client ? 'client' : 'talent'} />
        </header>
        {dealClosedOrSealed ? (
          <section className="space-y-3">
            <div className="py-3">
              <p className="text-[10px] font-black uppercase tracking-[0.1em] text-black/40">Negotiation history</p>
              <p className="mt-1 text-[13px] font-black">
                {thread.agreed_at
                  ? `Final agreed price: ${money(thread.amount, thread.currency)}`
                  : 'Negotiation closed without a final agreement'}
              </p>
              <p className="mt-1 text-[10.5px] text-black/50">
                This record is read-only. Deal management happens in My Deals.
              </p>
            </div>
            {offers.length > 0 ? (
              <NegotiationHistory borderless defaultOpen offers={offers} thread={thread} userId={user.id} />
            ) : (
              <p className="text-xs text-black/45">No proposal history is available.</p>
            )}
          </section>
        ) : (thread.price_type === 'range' || thread.price_negotiable) ? (
          <>
            <NegotiationPanel thread={thread} offers={offers} pending={pending} userId={user.id} currentUser={user}
              borderless showParties={false}
              busy={busy} offerMode={offerMode} amount={amount} note={note} error={offerError}
              onAmount={(value) => { setAmount(value); setOfferError('') }} onNote={setNote}
              onOpenOffer={openOffer} onCancelOffer={() => { setOfferMode(false); setOfferError('') }}
              onSubmitOffer={submitOffer}
              onRespond={(status) => act({ action: 'respond_offer', offer_id: pending.id, status })} />
            {offers.length > 0 && <NegotiationHistory borderless defaultOpen offers={offers} thread={thread} userId={user.id} />}
          </>
        ) : (
          <p className="py-3 text-xs text-black/55">
            This deal uses a fixed price and does not belong in Negotiation Center.
          </p>
        )}
        {cursor && <button type="button" onClick={async () => {
          try {
            const result = await api.getMessages(id, cursor)
            setOlder((current) => [...result.messages, ...current])
            setCursor(result.nextCursor)
          } catch (err) { setError(err.message) }
        }} className="px-4 py-2 text-xs font-bold text-[#0A13E6] hover:underline">Load older proposals</button>}
      </>}
    </section>
  )
}
