import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowUpRight, Loader2, Send, ShieldCheck, X } from 'lucide-react'
import AsooAiIcon from './AsooAiIcon.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { asooApi } from '../lib/api.js'
import { ASOO_MODULE_CONTEXTS, resolveAsooContext } from '../../shared/asooAi.js'

/**
 * Lightweight inline text renderer supporting **bold** segments safely without raw HTML.
 */
export function AsooRichText({ text = '' }) {
  const lines = String(text || '').split('\n')
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed">
      {lines.map((line, i) => {
        if (!line.trim()) return <div key={i} className="h-1" />
        const parts = line.split(/(\*\*[^*]+\*\*)/g)
        return (
          <p key={i}>
            {parts.map((part, j) =>
              part.startsWith('**') && part.endsWith('**') ? (
                <strong key={j} className="font-bold">
                  {part.slice(2, -2)}
                </strong>
              ) : (
                <span key={j}>{part}</span>
              ),
            )}
          </p>
        )
      })}
    </div>
  )
}

/**
 * Contextual Asoo AI launcher & slide-over drawer mounted inside Layout.jsx.
 * Understands the active Chombutar module (Home, Explore, Showroom, Bentofield,
 * Hits & Vibes, My Desk, EOMS, Global Calendar, Wallet, Corporate Dashboard, etc.)
 * without duplicating module functionality.
 */
export default function AsooAiLauncher() {
  const { user } = useAuth()
  const location = useLocation()
  const contextKey = resolveAsooContext(location.pathname)
  const moduleInfo = ASOO_MODULE_CONTEXTS[contextKey] || ASOO_MODULE_CONTEXTS.home
  const isFullWorkspace = location.pathname.startsWith('/asoo')
  const isInbox = location.pathname.startsWith('/inbox')

  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conversationId, setConversationId] = useState(null)
  const [messages, setMessages] = useState([])
  const endRef = useRef(null)

  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('chombutar:open-asoo-ai', onOpen)
    return () => window.removeEventListener('chombutar:open-asoo-ai', onOpen)
  }, [])

  useEffect(() => {
    if (isFullWorkspace) setOpen(false)
  }, [isFullWorkspace])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [open, messages.length, busy])

  if (!user?.id || isFullWorkspace || isInbox) return null

  const sendMessage = async (textToSend) => {
    const msg = String(textToSend || '').trim()
    if (!msg || busy) return
    setError('')
    setInput('')
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', content: msg }])
    setBusy(true)
    try {
      const res = await asooApi.chat({
        message: msg,
        module_context: contextKey,
        conversation_id: conversationId,
      })
      if (res?.conversation_id) setConversationId(res.conversation_id)
      if (res?.message) {
        setMessages((prev) => [...prev, res.message])
      }
    } catch (err) {
      setError(err?.message || 'Could not reach Asoo AI right now.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Asoo AI assistant"
          title={`Ask Asoo AI (${moduleInfo.label})`}
          className="fixed bottom-[74px] right-4 z-30 inline-flex h-12 items-center gap-2 rounded-full border-[1.5px] border-black bg-white pl-1.5 pr-3.5 text-[12px] font-black text-[#101735] shadow-[0_12px_28px_-10px_rgba(10,19,230,0.45)] transition hover:border-[#0A13E6] hover:text-[#0A13E6] active:scale-95 md:bottom-6 md:right-6"
        >
          <AsooAiIcon size={32} />
          <span className="hidden sm:inline">Asoo AI</span>
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Asoo AI contextual assistant"
          className="fixed inset-x-3 bottom-[70px] z-[70] flex max-h-[76dvh] flex-col overflow-hidden rounded-2xl border-[1.5px] border-black bg-[#F7F3EB] shadow-[0_28px_70px_-20px_rgba(10,19,230,0.5)] sm:inset-x-auto sm:right-6 sm:w-[400px] md:bottom-6"
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/10 bg-white px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <AsooAiIcon size={30} className="shrink-0" />
              <div className="min-w-0">
                <p className="truncate text-[13.5px] font-black text-[#101735]">Asoo AI</p>
                <p className="truncate text-[11px] font-semibold text-[#5B6387]">
                  Context: {moduleInfo.label} · CGTOIM
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Link
                to="/asoo"
                onClick={() => setOpen(false)}
                title="Open full Asoo AI workspace"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-black/10 bg-[#F7F3EB] px-2 text-[11px] font-bold text-[#0A13E6] hover:border-[#0A13E6]"
              >
                <span>Expand</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Asoo AI"
                className="grid h-8 w-8 place-items-center rounded-full text-black/60 hover:bg-black/5 hover:text-black"
              >
                <X size={17} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {messages.length === 0 ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#D9DFF9] bg-white p-3 space-y-1">
                  <p className="text-[12.5px] font-bold text-[#101735]">
                    How can I help inside {moduleInfo.label}?
                  </p>
                  <p className="text-[11.5px] text-black/60">{moduleInfo.summary}</p>
                </div>
                <div className="space-y-1.5">
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-black/45">
                    Suggested prompts
                  </p>
                  {moduleInfo.prompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => sendMessage(prompt)}
                      className="block w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-left text-[12px] font-semibold text-[#101735] transition hover:border-[#0A13E6] hover:text-[#0A13E6]"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col gap-1.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 ${
                      m.role === 'user'
                        ? 'bg-[#0A13E6] text-white'
                        : m.safeguard_code
                          ? 'border border-amber-300 bg-amber-50 text-amber-950'
                          : 'border border-black/10 bg-white text-[#101735]'
                    }`}
                  >
                    {m.safeguard_code && (
                      <p className="mb-1 inline-flex items-center gap-1 text-[10.5px] font-black uppercase tracking-wider text-amber-800">
                        <ShieldCheck size={12} aria-hidden="true" />
                        Commercial / Privacy Safeguard
                      </p>
                    )}
                    <AsooRichText text={m.content} />
                  </div>

                  {Array.isArray(m.cards_json) && m.cards_json.length > 0 && (
                    <div className="w-full space-y-1.5">
                      {m.cards_json.map((card, idx) => (
                        <Link
                          key={idx}
                          to={card.path || '/explore'}
                          onClick={() => setOpen(false)}
                          className="flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-white px-3 py-2 hover:border-[#0A13E6]"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[12px] font-bold text-[#101735]">{card.title}</p>
                            <p className="truncate text-[11px] text-black/55">{card.subtitle}</p>
                          </div>
                          <ArrowUpRight size={14} className="shrink-0 text-[#0A13E6]" aria-hidden="true" />
                        </Link>
                      ))}
                    </div>
                  )}

                  {Array.isArray(m.links_json) && m.links_json.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {m.links_json.map((lnk, idx) => (
                        <Link
                          key={idx}
                          to={lnk.path}
                          onClick={() => setOpen(false)}
                          className="inline-flex min-h-7 items-center gap-1 rounded-full border border-[#0A13E6]/30 bg-white px-2.5 text-[11px] font-bold text-[#0A13E6] hover:border-[#0A13E6]"
                        >
                          {lnk.label}
                          <ArrowUpRight size={11} aria-hidden="true" />
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            {busy && (
              <div className="inline-flex items-center gap-2 rounded-xl border border-black/10 bg-white px-3 py-2 text-[12px] font-semibold text-black/60">
                <Loader2 size={14} className="animate-spin text-[#0A13E6]" />
                Asoo AI is checking CGTOIM…
              </div>
            )}
            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
                {error}
              </p>
            )}
            <div ref={endRef} />
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              sendMessage(input)
            }}
            className="flex shrink-0 items-center gap-2 border-t border-black/10 bg-white p-2.5"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={`Ask Asoo AI about ${moduleInfo.label}…`}
              disabled={busy}
              className="h-9 min-w-0 flex-1 rounded-xl border border-black/15 bg-[#F7F3EB]/60 px-3 text-[12.5px] text-black outline-none focus:border-[#0A13E6]"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              aria-label="Send message to Asoo AI"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#0A13E6] text-white transition hover:opacity-95 disabled:opacity-40"
            >
              <Send size={15} aria-hidden="true" />
            </button>
          </form>
        </div>
      )}
    </>
  )
}
