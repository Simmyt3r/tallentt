// Path: src/components/LiveChatOverlay.jsx
import { useEffect, useRef, useState } from 'react'
import { ChevronDown, MessageSquare, Send, Trash2, X } from 'lucide-react'
import { Avatar } from './bentoCardShared'
import { getPrimaryIdentity, resolveIdentity } from '../lib/profile.js'

function chatSenderIdentity(msg) {
  const identity = resolveIdentity({
    username: msg.sender_username,
    full_name: msg.sender_full_name,
    avatar_url: msg.sender_avatar_url,
    role: msg.sender_role,
    company_suffix: msg.sender_company_suffix,
  })
  const name = getPrimaryIdentity(identity) || msg.sender_username || 'Subscriber'
  return { identity, name }
}

export default function LiveChatOverlay({
  messages = [],
  onSendMessage,
  onDeleteMessage,
  currentUserId = '',
  isHost = false,
  canChat = true,
  disabledReason = '',
  realtimeState = 'disabled',
  chatError = '',
  onClearError,
}) {
  const [open, setOpen] = useState(true)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [deletingId, setDeletingId] = useState('')
  const [unreadCount, setUnreadCount] = useState(0)
  const [isAtBottom, setIsAtBottom] = useState(true)

  const listRef = useRef(null)
  const prevCountRef = useRef(messages.length)
  const isAtBottomRef = useRef(true)

  useEffect(() => {
    const prevCount = prevCountRef.current
    const nextCount = messages.length
    prevCountRef.current = nextCount

    if (nextCount > prevCount) {
      if (!open || !isAtBottomRef.current) {
        setUnreadCount((count) => count + (nextCount - prevCount))
      }
    }

    if (open && isAtBottomRef.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages.length, open])

  function scrollToBottom() {
    if (!listRef.current) return
    listRef.current.scrollTop = listRef.current.scrollHeight
    isAtBottomRef.current = true
    setIsAtBottom(true)
    setUnreadCount(0)
  }

  function handleOpenToggle() {
    setOpen((prev) => {
      const next = !prev
      if (next) {
        setUnreadCount(0)
        requestAnimationFrame(() => scrollToBottom())
      }
      return next
    })
  }

  function handleListScroll() {
    const el = listRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 24
    isAtBottomRef.current = nearBottom
    setIsAtBottom(nearBottom)
    if (nearBottom) setUnreadCount(0)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    const trimmed = draft.trim()
    if (!trimmed || sending || !canChat || !onSendMessage) return
    setSending(true)
    setDraft('')
    requestAnimationFrame(() => scrollToBottom())
    try {
      await onSendMessage(trimmed)
    } catch {
      // Parent updates chatError cleanly; restore draft only if user hasn't typed a new one.
      setDraft((current) => (current ? current : trimmed))
    } finally {
      setSending(false)
    }
  }

  async function handleDelete(messageId) {
    if (!messageId || deletingId || !onDeleteMessage) return
    setDeletingId(messageId)
    try {
      await onDeleteMessage(messageId)
    } finally {
      setDeletingId('')
    }
  }

  const isRealtimeConnected = realtimeState === 'connected'

  return (
    <div
      className="pointer-events-none absolute inset-0 z-10"
      aria-label="Live broadcast chat overlay"
    >
      <button
        type="button"
        onClick={handleOpenToggle}
        aria-expanded={open}
        aria-label={open ? 'Hide live chat' : 'Show live chat'}
        className="pointer-events-auto absolute top-3 right-14 inline-flex h-9 items-center gap-1.5 rounded-full border border-white/20 bg-black/65 px-3 text-[11px] font-bold text-white backdrop-blur-md transition hover:bg-black/80"
      >
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${isRealtimeConnected ? 'bg-emerald-400' : 'bg-amber-400'}`}
          title={isRealtimeConnected ? 'Real-time WebSocket connected' : 'Syncing chat updates'}
        />
        <MessageSquare size={13} />
        <span>{open ? 'Hide chat' : 'Live chat'}</span>
        {!open && unreadCount > 0 && (
          <span className="rounded-full bg-[#0A13E6] px-1.5 py-0.5 text-[9.5px] font-black leading-none text-white tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <section
          aria-label="Live chat"
          className="pointer-events-auto absolute left-2 right-2 bottom-2 flex max-h-[44%] flex-col overflow-hidden rounded-2xl border border-white/15 bg-black/55 text-white shadow-xl backdrop-blur-md sm:left-auto sm:right-3 sm:bottom-12 sm:w-[310px] sm:max-h-[calc(100%-64px)]"
        >
          <header className="hidden items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5 sm:flex">
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${isRealtimeConnected ? 'bg-emerald-400' : 'bg-amber-400'}`}
              />
              <span className="truncate text-[11px] font-extrabold tracking-wide">Live Chat</span>
              <span className="text-[10px] font-semibold text-white/55 tabular-nums">
                {messages.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Collapse live chat"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white/75 transition hover:bg-white/15 hover:text-white"
            >
              <ChevronDown size={14} />
            </button>
          </header>

          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              ref={listRef}
              onScroll={handleListScroll}
              role="log"
              aria-live="polite"
              aria-label="Live chat messages"
              className="max-h-[42px] min-h-[24px] flex-1 space-y-1 overflow-y-auto px-2.5 py-1 sm:max-h-[172px] sm:min-h-[40px] sm:space-y-1.5 sm:py-1.5"
            >
              {messages.length === 0 ? (
                <p className="py-1 text-[11px] font-medium text-white/65">
                  No messages yet. Say hello to the stream!
                </p>
              ) : (
                messages.map((msg) => {
                  const { identity, name } = chatSenderIdentity(msg)
                  const canDelete = Boolean(
                    !msg._pending && msg.id && (isHost || (currentUserId && msg.sender_id === currentUserId)),
                  )
                  return (
                    <div
                      key={msg.id || msg.client_id}
                      className={`group flex items-start gap-1.5 text-[11.5px] leading-snug ${msg._pending ? 'opacity-65' : ''}`}
                    >
                      <Avatar
                        src={identity.avatarUrl}
                        name={name}
                        className="mt-0.5 h-5 w-5 shrink-0 ring-1 ring-white/25"
                      />
                      <div className="min-w-0 flex-1 break-words">
                        <span className="mr-1.5 inline-flex items-center gap-1 align-baseline font-bold text-white">
                          <span>{name}</span>
                          {msg.is_host && (
                            <span className="rounded bg-[#0A13E6] px-1 py-0.5 text-[8.5px] font-black uppercase tracking-wider text-white">
                              Host
                            </span>
                          )}
                        </span>
                        <span className="text-white/90">{msg.body}</span>
                      </div>
                      {canDelete && (
                        <button
                          type="button"
                          disabled={deletingId === msg.id}
                          onClick={() => handleDelete(msg.id)}
                          aria-label="Delete chat message"
                          title="Remove message"
                          className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-white/50 transition hover:bg-white/15 hover:text-white disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </div>
                  )
                })
              )}
            </div>

            {!isAtBottom && unreadCount > 0 && (
              <button
                type="button"
                onClick={scrollToBottom}
                className="absolute bottom-1.5 left-1/2 -translate-x-1/2 rounded-full bg-[#0A13E6] px-2.5 py-1 text-[10px] font-bold text-white shadow-md"
              >
                New messages ↓
              </button>
            )}
          </div>

          {chatError && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 border-t border-red-400/30 bg-red-950/85 px-2.5 py-1 text-[10.5px] font-semibold text-red-100"
            >
              <span className="min-w-0 flex-1 truncate">{chatError}</span>
              {onClearError && (
                <button
                  type="button"
                  onClick={onClearError}
                  aria-label="Dismiss chat error"
                  className="shrink-0 text-red-200 hover:text-white"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}

          <div className="border-t border-white/10 bg-black/35 px-2 py-1 sm:py-1.5">
            {!canChat ? (
              <p className="px-1 py-0.5 text-[10.5px] font-medium text-white/70">
                {disabledReason || 'Live chat is unavailable right now.'}
              </p>
            ) : (
              <form onSubmit={handleSubmit} className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={300}
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value)
                    if (chatError && onClearError) onClearError()
                  }}
                  placeholder="Say something live…"
                  aria-label="Live chat message"
                  className="h-7 min-w-0 flex-1 rounded-full border border-white/20 bg-white/10 px-3 text-[11.5px] text-white placeholder:text-white/55 outline-none focus:border-white/70 sm:h-8"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  aria-label="Send live chat message"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#0A13E6] text-white transition hover:bg-[#1e28ff] disabled:opacity-40 sm:h-8 sm:w-8"
                >
                  <Send size={13} />
                </button>
              </form>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
