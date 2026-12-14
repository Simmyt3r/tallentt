import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, RefreshCw, Send, Trash2 } from 'lucide-react'
import { api } from '../lib/api.js'
import MessageActions from '../components/MessageActions.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { workLabels } from '../components/BookingProgress.jsx'
import UserIdentity from '../components/UserIdentity.jsx'
import DealCallControls from '../components/DealCallControls.jsx'
import { getPrimaryIdentity, identityFromRow } from '../lib/profile.js'

const money = (amount, currency = 'NGN') =>
  new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: currency || 'NGN',
    maximumFractionDigits: 0,
  }).format(Number(amount || 0))

const statusLabel = {
  not_funded: 'Awaiting payment',
  secured: 'Payment secured',
  released: 'Payment released',
  cancelled: 'Cancelled',
  refunded: 'Refunded to wallet',
}

function conversationStatusText(item) {
  const negotiable = item.price_type === 'range' || Boolean(item.price_negotiable)
  if (['cancelled', 'refunded', 'released'].includes(item.status)) {
    return item.agreed_at
      ? `${statusLabel[item.status]} • ${money(item.amount, item.currency)}`
      : statusLabel[item.status]
  }
  if (item.status === 'secured') {
    const work = workLabels[item.work_status] || 'Payment secured'
    return `${work} • ${money(item.amount, item.currency)}`
  }
  if (negotiable && !item.agreed_at) return 'Price in Negotiation Center'
  if (item.agreed_at) {
    const stage = item.checkout_locked_at
      ? 'Checkout in progress'
      : item.contacts_unlocked
        ? 'Awaiting payment'
        : 'Pending acceptance'
    return `Agreed • ${money(item.amount, item.currency)} · ${stage}`
  }
  return item.contacts_unlocked ? statusLabel[item.status] : 'Pending acceptance'
}

const button =
  'px-3 py-2 rounded-full border-[1.5px] border-black/20 text-xs font-semibold disabled:opacity-40 hover:bg-black/5 transition'

function ErrorNotice({ message, onRetry }) {
  return (
    <div
      role="alert"
      className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-[14px] p-3 flex flex-wrap items-center gap-2"
    >
      <span className="flex-1 min-w-0 break-words">{message}</span>
      {onRetry && (
        <button type="button" title="Refresh" aria-label="Refresh" onClick={onRetry} className="p-2">
          <RefreshCw size={15} />
        </button>
      )}
    </div>
  )
}

export default function Messages({ embedded = false, searchText = '' }) {
  const [params, setParams] = useSearchParams()
  const setChatParams = next => setParams(embedded ? {tab:'bento',...next}:next)
  const selected = params.get('escrow')
  const [items, setItems] = useState([])
  const [cursor, setCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [paging, setPaging] = useState(false)
  const cursorInitialized = useRef(false)

  useEffect(() => {
    let stopped = false
    let timer
    const load = async () => {
      try {
        const data = await api.getConversations()
        if (stopped) return
        setItems((previous) => [
          ...data.conversations,
          ...previous.filter((old) => !data.conversations.some((fresh) => fresh.id === old.id)),
        ])
        if (!cursorInitialized.current) {
          setCursor(data.nextCursor)
          cursorInitialized.current = true
        }
        setError('')
      } catch (e) {
        if (!stopped) setError(e.message)
      } finally {
        if (!stopped) {
          setLoading(false)
          timer = setTimeout(load, 15000)
        }
      }
    }
    load()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [retry])

  async function removeChat(item) {
    if (!window.confirm('Remove this chat from your inbox? The deal and its records remain in My Deals.')) return
    try {
      await api.hideConversation(item.id)
      setItems((previous) => previous.filter((entry) => entry.id !== item.id))
      if (selected === item.id) setChatParams({})
    } catch (err) {
      setError(err.message || 'Could not remove this chat.')
    }
  }

  async function moreConversations() {
    setPaging(true)
    try {
      const data = await api.getConversations(cursor)
      setItems((previous) => [
        ...previous,
        ...data.conversations.filter((next) => !previous.some((old) => old.id === next.id)),
      ])
      setCursor(data.nextCursor)
    } catch (e) {
      setError(e.message)
    } finally {
      setPaging(false)
    }
  }

  const filteredItems = items.filter(item => !searchText || [item.hat_title,item.peer_username,item.peer_full_name,item.status].some(value => String(value || '').toLowerCase().includes(searchText.toLowerCase().trim())))
  return (
    <div className="max-w-6xl mx-auto md:space-y-4">
      {!embedded && <header className={`${selected ? 'hidden md:block' : ''} sticky top-14 md:top-16 z-10 -mx-4 border-b border-black/10 bg-[#F7F3EB]/95 px-4 py-3 backdrop-blur-lg`}><h1 className="text-[22px] font-bold">Bento Chat</h1><p className="text-[12px] text-black/55">Your conversations about booked work.</p></header>}
      <div
        className={`grid md:grid-cols-[260px_minmax(0,1fr)] border-[1.5px] border-black rounded-[20px] bg-white overflow-hidden ${
          selected
            ? '-mx-4 h-[calc(100dvh-152px)] min-h-0 rounded-none border-x-0 md:mx-0 md:h-[calc(100dvh-190px)] md:min-h-[520px] md:max-h-[760px] md:rounded-[20px] md:border-[1.5px]'
            : 'min-h-[560px]'
        }`}
      >
        <aside
          aria-label="Deal conversations"
          className={`${selected ? 'hidden md:flex' : 'flex'} md:border-r border-black/15 min-w-0 min-h-0 flex-col overflow-hidden`}
        >
          {error && (
            <div className="p-3">
              <ErrorNotice message={error} onRetry={() => setRetry((n) => n + 1)} />
            </div>
          )}
          {loading && <p className="p-5 text-sm text-black/50">Loading conversations...</p>}
          {!loading && !items.length && !error && (
            <div className="p-5 space-y-3 text-sm text-black/60">
              <p>No jobs yet. Hire from Bento Field.</p>
              <Link className="underline" to="/showroom">
                Browse talent
              </Link>
            </div>
          )}
          <ul className="flex-1 min-h-0 overflow-y-auto divide-y divide-black/10">
            {filteredItems.map((item) => (
              <li key={item.id} className={`relative ${selected === item.id ? 'bg-[#0A13E6]/5' : ''}`}>
                <button
                  type="button"
                  onClick={() => setChatParams({ escrow: item.id })}
                  aria-current={selected === item.id ? 'page' : undefined}
                  aria-label={`Open conversation with ${getPrimaryIdentity(identityFromRow(item, 'peer')) || 'this user'} about ${item.hat_title}`}
                  className="absolute inset-0 w-full hover:bg-black/5"
                />
                <div
                  className={`pointer-events-none relative p-4 flex gap-3 min-w-0 ${
                    selected === item.id ? 'border-l-4 border-[#0A13E6]' : ''
                  }`}
                >
                  <UserIdentity
                    user={identityFromRow(item, 'peer')}
                    align="start"
                    gap="gap-3"
                    className="flex-1"
                    avatarClassName="w-9 h-9"
                    nameClassName="text-sm font-semibold"
                    usernameClassName="text-[11px] font-semibold text-black/50 leading-tight"
                  >
                    <span className="block text-xs text-black/60 truncate">{item.hat_title}</span>
                    <span className="block text-[11px] text-black/50 mt-1">
                      {conversationStatusText(item)}
                    </span>
                  </UserIdentity>
                  {item.unread_count > 0 && (
                    <span
                      aria-label={`${item.unread_count} unread`}
                      className="self-start text-[10px] bg-[#0A13E6] text-white rounded-full px-1.5 py-0.5"
                    >
                      {item.unread_count}
                    </span>
                  )}
                </div>
                <button type="button" aria-label={`Delete chat about ${item.hat_title}`}
                  title="Remove chat from inbox"
                  onClick={() => removeChat(item)}
                  className="absolute top-2 right-2 z-10 h-9 w-9 grid place-items-center rounded-full bg-white border border-black/10 text-red-600 hover:bg-red-50">
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
          {cursor && (
            <button type="button" className={`${button} m-3`} disabled={paging} onClick={moreConversations}>
              Load more deals
            </button>
          )}
        </aside>

        {selected ? (
          <BookingThread key={selected} id={selected} onBack={() => setChatParams({})} />
        ) : (
          <div className="hidden md:grid place-items-center min-h-[520px] text-sm text-black/50">
            Select a deal conversation.
          </div>
        )}
      </div>
    </div>
  )
}

export function BookingThread({ id, onBack }) {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [syncError, setSyncError] = useState('')
  const [text, setText] = useState('')
  const [reply, setReply] = useState(null)
  const [busy, setBusy] = useState(false)
  const [history, setHistory] = useState(false)
  const [paging, setPaging] = useState(false)
  const scrollRef = useRef(null)
  const mounted = useRef(true)
  const sequence = useRef(0)
  const retryPayload = useRef(null)
  const busyRef = useRef(false)

  const load = useCallback(async () => {
    const requestNumber = ++sequence.current
    const next = await api.getMessages(id)
    if (!mounted.current || requestNumber !== sequence.current) return
    const scroller = scrollRef.current
    const atBottom = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 100
    setData(next)
    setSyncError('')
    if (atBottom) {
      requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
      })
    }
    const lastId = next.messages.filter((message) => message.kind !== 'offer').at(-1)?.id
    if (lastId && atBottom && !document.hidden && next.messages.some(message => message.sender_id !== user.id && message.kind === 'message' && !message.read_at)) {
      await api.messageAction({ action: 'read_messages', escrow_id: id, through_id: lastId })
      window.dispatchEvent(new Event('inbox:read'))
    }
  }, [id, user.id])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      sequence.current++
    }
  }, [])

  useEffect(() => {
    busyRef.current = busy
  }, [busy])

  useEffect(() => {
    let stopped = false
    let timer
    const poll = async () => {
      try {
        if (!document.hidden && !history && !busyRef.current) await load()
      } catch (e) {
        if (!stopped) setSyncError(e.message)
      } finally {
        if (!stopped) timer = setTimeout(poll, 8000)
      }
    }
    poll()
    return () => {
      stopped = true
      sequence.current++
      clearTimeout(timer)
    }
  }, [load, history])

  async function run(operation) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await operation()
      setHistory(false)
    } catch (e) {
      if (mounted.current) setError(e.message)
    } finally {
      if (mounted.current) {
        try {
          await load()
        } catch (e) {
          setSyncError(e.message)
        }
        setBusy(false)
      }
    }
  }

  async function sendMessage(event) {
    event.preventDefault()
    if (busy || !text.trim()) return
    const payload = {
      action: 'send_message',
      escrow_id: id,
      body: text,
      reply_to_id: reply?.id || null,
    }
    const fingerprint = JSON.stringify(payload)
    if (retryPayload.current?.fingerprint !== fingerprint) {
      retryPayload.current = { fingerprint, token: crypto.randomUUID() }
    }
    await run(async () => {
      await api.messageAction({ ...payload, client_token: retryPayload.current.token })
      retryPayload.current = null
      setText('')
      setReply(null)
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    })
  }

  async function older() {
    setPaging(true)
    setHistory(true)
    sequence.current++
    const oldHeight = scrollRef.current?.scrollHeight || 0
    try {
      const previous = await api.getMessages(id, data.nextCursor)
      if (!mounted.current) return
      setData((current) => ({
        ...current,
        messages: [...previous.messages, ...current.messages],
        nextCursor: previous.nextCursor,
      }))
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop += scrollRef.current.scrollHeight - oldHeight
        }
      })
    } catch (e) {
      setError(e.message)
    } finally {
      setPaging(false)
    }
  }

  if (!data) {
    return (
      <section className="p-5 h-full min-h-0 flex-1 space-y-4 overflow-y-auto">
        <button type="button" className={button} onClick={onBack}>
          Back to conversations
        </button>
        {syncError ? (
          <ErrorNotice message={syncError} onRetry={() => load().catch((e) => setSyncError(e.message))} />
        ) : (
          <p className="text-sm text-black/50">Loading conversation...</p>
        )}
      </section>
    )
  }

  const thread = data.thread
  const closed = ['cancelled', 'refunded'].includes(thread.status)
  const threadNegotiable = thread.price_type === 'range' || Boolean(thread.price_negotiable)
  const dealStatus =
    ['secured', 'released', 'refunded'].includes(thread.status)
      ? workLabels[thread.work_status] || statusLabel[thread.status] || 'Active deal'
      : thread.status === 'not_funded'
        ? threadNegotiable && !thread.agreed_at
          ? 'Negotiating price'
          : !thread.contacts_unlocked
            ? 'Pending acceptance'
            : thread.checkout_locked_at
              ? 'Checkout in progress'
              : statusLabel.not_funded
        : statusLabel[thread.status] || thread.status
  return (
    <section className="min-w-0 min-h-0 h-full flex flex-col bg-white">
      <header className="shrink-0 border-b border-black/10 px-3 sm:px-4 py-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            title="Back to conversations"
            aria-label="Back to conversations"
            className="min-h-10 min-w-10 shrink-0 grid place-items-center -ml-1 rounded-full hover:bg-black/5"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="min-w-0 flex-1">
            <UserIdentity
              user={thread.peer}
              avatarClassName="w-9 h-9"
              nameAs="h2"
              nameClassName="text-[13px] font-black"
              usernameClassName="text-[10px] font-semibold text-black/45 leading-tight"
            >
              <Link
                to={`/hat/${thread.hat_id}`}
                className="block max-w-full truncate text-[10px] font-semibold text-black/45"
              >
                {thread.hat_title}
              </Link>
            </UserIdentity>
          </div>

        </div>
        <div className="mt-2 ml-8 sm:ml-12 flex min-w-0 items-center gap-2 text-[10px] font-semibold text-black/45">
          <span className="truncate">{dealStatus}</span>
          <span aria-hidden="true">•</span>
          <span className="shrink-0 font-black text-black/65">{money(thread.amount, thread.currency)}</span>
          <span aria-hidden="true">•</span>
          <span className="shrink-0">Private deal conversation</span>
        </div>
      </header>

      <DealCallControls
        escrowId={id}
        threadKind="bento"
        threadId={id}
        useDealCalls={
          thread.status === 'secured'
          && thread.contacts_unlocked === true
          && !['disputed', 'completed'].includes(thread.work_status)
        }
        enabled={true}
        peerId={thread.peer?.id || null}
        peerName={getPrimaryIdentity(thread.peer)}
        isBlocked={Boolean(thread.is_blocked)}
        blockedByMe={Boolean(thread.blocked_by_me)}
        onBlockChange={() => load().catch(() => {})}
      />

      <div
        ref={scrollRef}
        role="region"
        aria-label="Message history"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-[#FAFAF8] px-3 sm:px-4 py-3 sm:py-4 space-y-2.5 scroll-smooth"
      >
        {history && (
          <button
            type="button"
            className={button}
            onClick={() => {
              setHistory(false)
              load().catch((e) => setSyncError(e.message))
            }}
          >
            Return to latest messages
          </button>
        )}
        {data.nextCursor && (
          <div className="text-center">
            <button type="button" className={button} disabled={paging || busy} onClick={older}>
              {paging ? 'Loading...' : 'Load older messages'}
            </button>
          </div>
        )}
        {!data.messages.some((message) => message.kind !== 'offer') && (
          <div className="py-12 text-center">
            <p className="text-[13px] font-black text-black/45">No messages yet</p>
            <p className="mt-1 text-[11px] text-black/35">Start the conversation about this deal.</p>
          </div>
        )}
        {data.messages.filter((message) => message.kind !== 'offer').map((message) => {
          const own = message.sender_id === user.id
          return (
            <article
              key={message.id}
              className={`max-w-[88%] sm:max-w-[72%] w-fit rounded-[16px] px-3.5 py-2.5 shadow-sm ${
                own
                  ? 'ml-auto bg-[#0A13E6] text-white'
                  : 'bg-white text-black border border-black/[0.08]'
              }`}
            >
              <MessageActions message={message} own={own} canReply={!closed}
                onReply={selected=>{setReply(selected);document.getElementById(`message-${id}`)?.focus()}}>
              {message.body && (
                <>
                {message.reply_body && <blockquote className="mb-2 whitespace-pre-wrap break-words [overflow-wrap:anywhere] border-l-2 border-current/30 pl-2 text-xs opacity-75"><span className="block font-semibold">{message.reply_sender_id === user.id ? 'You' : getPrimaryIdentity(thread.peer)}</span>{message.reply_body}</blockquote>}
                <p className="text-[13px] leading-[1.45] whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {message.body}
                </p>
                </>
              )}
              <time
                dateTime={message.created_at}
                className={`mt-1.5 block text-[9px] ${own ? 'text-white/60' : 'text-black/35'}`}
              >
                {new Date(message.created_at).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
              </MessageActions>
            </article>
          )
        })}
      </div>

      <div className="shrink-0 border-t border-black/10 bg-white/98 backdrop-blur p-2.5 sm:p-3">
        {error && <ErrorNotice message={error} />}
        {syncError && (
          <div className="mb-2">
            <ErrorNotice message={syncError} onRetry={() => load().catch((e) => setSyncError(e.message))} />
          </div>
        )}
        {closed ? (
          <p className="text-[12px] text-center text-black/45">This deal is closed. The conversation is read-only.</p>
        ) : (
          <>
          {reply && <div className="mb-2 flex items-center gap-2 rounded-xl bg-blue-50 p-3 text-xs"><div className="min-w-0 flex-1"><span className="sr-only">Reply preview</span><p className="truncate">{reply.body}</p></div><button type="button" aria-label="Cancel reply" onClick={() => setReply(null)}>Cancel</button></div>}
          <form onSubmit={sendMessage} className="flex items-end gap-2">
            <label htmlFor={`message-${id}`} className="sr-only">Message</label>
            <textarea
              id={`message-${id}`}
              rows={1}
              maxLength={2000}
              required
              value={text}
              disabled={busy}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  event.currentTarget.form.requestSubmit()
                }
              }}
              placeholder="Type a message…"
              className="min-h-[44px] max-h-24 flex-1 resize-none rounded-[22px] border-[1.5px] border-black/15 bg-[#FCFBF8] px-4 py-3 text-[13px] outline-none focus:border-black/35"
            />
            <button
              type="submit"
              aria-label="Send"
              disabled={busy || !text.trim()}
              className="h-11 w-11 shrink-0 rounded-full bg-[#0A13E6] text-white grid place-items-center disabled:opacity-40"
            >
              <Send size={16} />
            </button>
          </form>
          </>
        )}
      </div>

    </section>
  )

}
