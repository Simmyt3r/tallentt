import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowUpRight,
  ClipboardCheck,
  Loader2,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react'
import AsooAiIcon from '../components/AsooAiIcon.jsx'
import { AsooRichText } from '../components/AsooAiLauncher.jsx'
import { asooApi } from '../lib/api.js'
import { ASOO_MODULE_CONTEXTS } from '../../shared/asooAi.js'

const STATUS_STYLE = {
  Implemented: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  'Partially implemented': 'bg-amber-50 text-amber-800 border-amber-200',
  'Requires enhancement': 'bg-blue-50 text-blue-800 border-blue-200',
  'Designed only': 'bg-black/[0.05] text-black/70 border-black/15',
  'Not implemented': 'bg-red-50 text-red-800 border-red-200',
}

/**
 * Full dedicated Asoo AI conversational workspace (/asoo).
 * Layered directly on top of CGTOIM (no duplicate matching engine or dashboards).
 */
export default function AsooAi() {
  const [tab, setTab] = useState('chat') // chat | usage | audit
  const [overview, setOverview] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeConvId, setActiveConvId] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const endRef = useRef(null)

  const loadOverview = useCallback(async () => {
    try {
      const data = await asooApi.getOverview()
      setOverview(data)
    } catch (err) {
      setError(err?.message || 'Could not load Asoo AI.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadOverview()
  }, [loadOverview])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length, busy])

  const openConversation = async (id) => {
    setError('')
    setTab('chat')
    setActiveConvId(id)
    try {
      const data = await asooApi.getConversation(id)
      setMessages(Array.isArray(data?.messages) ? data.messages : [])
    } catch (err) {
      setError(err?.message || 'Could not open conversation.')
    }
  }

  const startNewChat = () => {
    setActiveConvId(null)
    setMessages([])
    setError('')
    setTab('chat')
  }

  const handleDeleteConv = async (id) => {
    try {
      await asooApi.deleteConversation(id)
      if (activeConvId === id) startNewChat()
      loadOverview()
    } catch (err) {
      setError(err?.message || 'Could not remove conversation.')
    }
  }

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
        module_context: 'asoo',
        conversation_id: activeConvId,
      })
      if (res?.conversation_id) setActiveConvId(res.conversation_id)
      if (res?.message) setMessages((prev) => [...prev, res.message])
      loadOverview()
    } catch (err) {
      setError(err?.message || 'Could not reach Asoo AI.')
    } finally {
      setBusy(false)
    }
  }

  const conversations = Array.isArray(overview?.conversations) ? overview.conversations : []
  const usageRows = Array.isArray(overview?.usage_summary) ? overview.usage_summary : []
  const auditMatrix = Array.isArray(overview?.audit_matrix) ? overview.audit_matrix : []
  const prompts = ASOO_MODULE_CONTEXTS.asoo.prompts

  return (
    <main className="mx-auto max-w-[1280px] space-y-4 pb-16">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D9DFF9] bg-white p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <AsooAiIcon size={44} className="shrink-0" />
          <div className="min-w-0">
            <h1 className="text-[20px] font-black tracking-tight text-[#101735] sm:text-[22px]">
              Asoo AI
            </h1>
            <p className="text-[12px] text-[#5B6387]">
              Unified assistant powered by CGTOIM ·{' '}
              {overview?.ai_identity?.provider_configured
                ? `Rules-first + ${overview.ai_identity.model_tier}`
                : 'CGTOIM Rules-First Mode'}
            </p>
          </div>
        </div>

        <nav className="flex flex-wrap gap-1.5" aria-label="Asoo AI views">
          {[
            { id: 'chat', label: 'Workspace', icon: MessageSquarePlus },
            { id: 'usage', label: overview?.is_admin ? 'Cost & Usage (Admin)' : 'My Usage', icon: Activity },
            { id: 'audit', label: 'CGTOIM Audit', icon: ClipboardCheck },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              aria-pressed={tab === id}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-bold transition ${
                tab === id
                  ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                  : 'border-black/15 bg-white text-black/75 hover:border-[#0A13E6]'
              }`}
            >
              <Icon size={14} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-semibold text-red-700">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-black/10 bg-white py-20 text-[13px] text-black/55">
          <Loader2 size={18} className="mr-2 animate-spin text-[#0A13E6]" />
          Loading Asoo AI workspace…
        </div>
      ) : tab === 'chat' ? (
        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          {/* History Sidebar */}
          <aside className="rounded-2xl border border-black/10 bg-white p-3 space-y-2.5 lg:max-h-[70dvh] lg:overflow-y-auto">
            <button
              type="button"
              onClick={startNewChat}
              className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#E9ECFF] px-3 text-[12px] font-bold text-[#0A13E6] hover:bg-[#DDE3FF]"
            >
              <MessageSquarePlus size={15} aria-hidden="true" />
              New conversation
            </button>

            {conversations.length === 0 ? (
              <p className="px-2 py-4 text-center text-[11.5px] text-black/45">
                Your Asoo AI conversations stay private to your account.
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conv) => (
                  <li key={conv.id} className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openConversation(conv.id)}
                      className={`min-w-0 flex-1 truncate rounded-lg px-2.5 py-2 text-left text-[12px] font-semibold transition ${
                        activeConvId === conv.id
                          ? 'bg-[#0A13E6] text-white'
                          : 'text-black/75 hover:bg-black/[0.04]'
                      }`}
                    >
                      {conv.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteConv(conv.id)}
                      aria-label={`Delete ${conv.title}`}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-black/40 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          {/* Conversational Workspace */}
          <section className="flex min-h-[60dvh] max-h-[72dvh] flex-col overflow-hidden rounded-2xl border border-black/10 bg-white">
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              {messages.length === 0 ? (
                <div className="mx-auto max-w-[600px] space-y-5 py-6 text-center">
                  <AsooAiIcon size={56} className="mx-auto" />
                  <div className="space-y-1.5">
                    <h2 className="text-[19px] font-black text-[#101735]">
                      Ask Asoo AI anything about Chombutar
                    </h2>
                    <p className="text-[13px] text-black/60">
                      Search talents and all 11 engagement types, inspect your authorised CGTOIM intelligence, get EOMS or escrow guidance, or jump straight to any module.
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 text-left">
                    {prompts.map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => sendMessage(p)}
                        className="rounded-xl border border-black/15 bg-[#F7F3EB]/60 px-3.5 py-2.5 text-[12.5px] font-semibold text-[#101735] transition hover:border-[#0A13E6] hover:bg-white hover:text-[#0A13E6]"
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-black/50">
                    <ShieldCheck size={13} className="text-[#0A13E6]" aria-hidden="true" />
                    Complies with RBAC, privacy rules, escrow protection, and commercial safeguards.
                  </p>
                </div>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-2 ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-4 py-3 ${
                        m.role === 'user'
                          ? 'bg-[#0A13E6] text-white'
                          : m.safeguard_code
                            ? 'border border-amber-300 bg-amber-50 text-amber-950'
                            : 'border border-black/10 bg-[#F7F3EB]/55 text-[#101735]'
                      }`}
                    >
                      {m.safeguard_code && (
                        <p className="mb-1 inline-flex items-center gap-1 text-[10.5px] font-black uppercase tracking-wider text-amber-800">
                          <ShieldCheck size={12} aria-hidden="true" />
                          Commercial / Privacy Safeguard
                        </p>
                      )}
                      <AsooRichText text={m.content} />
                      {m.role === 'assistant' && m.engine_mode && (
                        <p className="mt-1.5 text-[10px] font-semibold text-black/45">
                          Mode: {m.engine_mode}
                          {m.model_name ? ` (${m.model_name})` : ''}
                          {typeof m.latency_ms === 'number' && m.latency_ms > 0 ? ` · ${m.latency_ms}ms` : ''}
                        </p>
                      )}
                    </div>

                    {Array.isArray(m.cards_json) && m.cards_json.length > 0 && (
                      <div className="grid w-full max-w-[85%] gap-2 sm:grid-cols-2">
                        {m.cards_json.map((card, idx) => (
                          <Link
                            key={idx}
                            to={card.path || '/explore'}
                            className="flex items-center justify-between gap-2 rounded-xl border border-black/15 bg-white p-3 hover:border-[#0A13E6]"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-[12.5px] font-bold text-[#101735]">{card.title}</p>
                              <p className="truncate text-[11px] text-black/55">{card.subtitle}</p>
                            </div>
                            <ArrowUpRight size={15} className="shrink-0 text-[#0A13E6]" aria-hidden="true" />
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
                            className="inline-flex min-h-8 items-center gap-1 rounded-full border border-[#0A13E6]/30 bg-white px-3 text-[11.5px] font-bold text-[#0A13E6] hover:border-[#0A13E6]"
                          >
                            {lnk.label}
                            <ArrowUpRight size={12} aria-hidden="true" />
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}

              {busy && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-black/10 bg-[#F7F3EB]/60 px-3.5 py-2.5 text-[12.5px] font-semibold text-black/65">
                  <Loader2 size={15} className="animate-spin text-[#0A13E6]" />
                  Asoo AI is querying CGTOIM…
                </div>
              )}
              <div ref={endRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault()
                sendMessage(input)
              }}
              className="flex shrink-0 items-center gap-2 border-t border-black/10 bg-[#F7F3EB]/40 p-3"
            >
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask Asoo AI to discover talent, search EOMS, explain rules, or navigate…"
                disabled={busy}
                className="h-11 min-w-0 flex-1 rounded-xl border border-black/15 bg-white px-4 text-[13px] text-black outline-none focus:border-[#0A13E6]"
              />
              <button
                type="submit"
                disabled={busy || !input.trim()}
                aria-label="Send message"
                className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#0A13E6] px-4 text-[13px] font-bold text-white transition hover:opacity-95 disabled:opacity-40"
              >
                <Send size={15} aria-hidden="true" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </section>
        </div>
      ) : tab === 'usage' ? (
        <section className="rounded-2xl border border-black/10 bg-white p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-[16px] font-black text-[#101735]">
              {overview?.is_admin ? 'Platform AI & ODMS Cost Monitoring' : 'Your Asoo AI Usage'}
            </h2>
            <p className="text-[12px] text-black/60">
              Logged directly into Chombutar’s existing <code>odms_cost_events</code> monitoring ledger. Rules-first queries run at zero model inference cost.
            </p>
          </div>
          {usageRows.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-black/50">No Asoo AI usage recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-[12.5px]">
                <thead className="border-b border-black/10 text-[11px] uppercase tracking-wider text-black/50">
                  <tr>
                    <th className="py-2 pr-4">Category</th>
                    <th className="py-2 pr-4">Calls</th>
                    <th className="py-2 pr-4">Units</th>
                    {overview?.is_admin && <th className="py-2">Est. Cost (kobo)</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/10">
                  {usageRows.map((row) => (
                    <tr key={row.category}>
                      <td className="py-2.5 pr-4 font-bold text-[#101735]">{row.category}</td>
                      <td className="py-2.5 pr-4">{row.calls}</td>
                      <td className="py-2.5 pr-4">{Number(row.total_units || 0).toFixed(1)}</td>
                      {overview?.is_admin && (
                        <td className="py-2.5">{Number(row.estimated_cost_kobo || 0).toFixed(2)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-black/10 bg-white p-5 space-y-4">
          <div className="space-y-1">
            <h2 className="text-[16px] font-black text-[#101735]">
              CGTOIM &amp; Asoo AI Implementation Status Audit
            </h2>
            <p className="text-[12px] text-black/60">
              Evidence-based consolidation matrix verified directly against the current repository. Design approval is never listed as completed software without code evidence.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-[12px]">
              <thead className="border-b border-black/10 text-[11px] uppercase tracking-wider text-black/50">
                <tr>
                  <th className="py-2 pr-4">Component</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Evidence</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/10 align-top">
                {auditMatrix.map((row) => (
                  <tr key={row.component}>
                    <td className="py-3 pr-4 font-bold text-[#101735] whitespace-nowrap">{row.component}</td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${
                          STATUS_STYLE[row.status] || 'bg-black/5 text-black/70 border-black/15'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-black/70">{row.evidence}</td>
                    <td className="py-3 text-black/70">{row.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  )
}
