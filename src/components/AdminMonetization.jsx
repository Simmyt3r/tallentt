import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, RefreshCw, ShieldAlert } from 'lucide-react'
import { api } from '../lib/api.js'
import { COPYRIGHT_REASONS, STRIKE_LABELS, commissionLabel, fmtNgn } from '../../shared/monetization.js'

const SUB_TABS = [
  ['overview', 'Summary'],
  ['config', 'Commissions'],
  ['reports', 'Copyright'],
  ['appeals', 'Appeals'],
  ['transactions', 'Transactions'],
  ['products', 'Products'],
  ['strikes', 'Strikes & Audit'],
]

const REASON_LABELS = Object.fromEntries(COPYRIGHT_REASONS.map((r) => [r.key, r.label]))

function safeHref(url) {
  try {
    const u = new URL(String(url || '').trim())
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''
  } catch {
    return ''
  }
}

function csvCell(value) {
  const s = String(value ?? '')
  return `"${s.replace(/"/g, '""')}"`
}

function formatDate(v) {
  if (!v) return '—'
  try {
    return new Date(v).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return String(v)
  }
}

function StatusTag({ status }) {
  const map = {
    published: 'bg-[#E8FFE6] text-[#0A7A00]',
    completed: 'bg-[#E8FFE6] text-[#0A7A00]',
    dismissed: 'bg-[#E8FFE6] text-[#0A7A00]',
    reinstated: 'bg-[#E8FFE6] text-[#0A7A00]',
    open: 'bg-[#FFF6DB] text-[#8A6D00]',
    awaiting_collaborators: 'bg-[#FFF6DB] text-[#8A6D00]',
    unpublished: 'bg-[#F5F3EF] text-black/60',
    restricted: 'bg-red-50 text-red-700',
    removed: 'bg-red-50 text-red-700',
    upheld: 'bg-red-50 text-red-700',
    refunded: 'bg-[#FFF6DB] text-[#8A6D00]',
    chargeback: 'bg-red-50 text-red-700',
  }
  return (
    <span className={`inline-block rounded-md px-2 py-0.5 text-[10.5px] font-bold capitalize ${map[status] || 'bg-[#F5F3EF] text-black/65'}`}>
      {String(status || 'unknown').replace(/_/g, ' ')}
    </span>
  )
}

export default function AdminMonetization() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [subTab, setSubTab] = useState('overview')
  const [busy, setBusy] = useState('')

  // Editable config drafts keyed by category_slug
  const [drafts, setDrafts] = useState({})
  // Per-report review state keyed by report.id
  const [reportForm, setReportForm] = useState({})
  // Per-appeal review note keyed by appeal.id
  const [appealNotes, setAppealNotes] = useState({})

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await api.getAdminMonetizationDashboard()
      setData(res)
      const nextDrafts = {}
      for (const c of res?.config || []) {
        nextDrafts[c.category_slug] = {
          commission_pct: (Number(c.commission_bps) / 100).toString(),
          min_price_ngn: String(c.min_price_ngn ?? 100),
          max_price_ngn: String(c.max_price_ngn ?? 50000000),
          enabled: c.enabled !== false,
        }
      }
      setDrafts(nextDrafts)
    } catch (err) {
      setError(err.message || 'Could not load monetization operations.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const openReportsCount = useMemo(
    () => (data?.reports || []).filter((r) => r.status === 'open').length,
    [data],
  )
  const openAppealsCount = useMemo(
    () => (data?.appeals || []).filter((a) => a.status === 'open').length,
    [data],
  )

  async function saveCategory(slug) {
    const d = drafts[slug]
    if (!d) return
    const pct = Number(d.commission_pct)
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) {
      setError('Commission percentage must be between 0% and 50%.')
      return
    }
    const commission_bps = Math.round(pct * 100)
    setBusy(`cfg-${slug}`)
    setError('')
    setNotice('')
    try {
      await api.monetizationAction({
        action: 'admin_update_config',
        category_slug: slug,
        commission_bps,
        min_price_ngn: Math.max(0, Number.parseInt(d.min_price_ngn, 10) || 0),
        max_price_ngn: Math.max(0, Number.parseInt(d.max_price_ngn, 10) || 0),
        enabled: Boolean(d.enabled),
      })
      setNotice(`Saved commission rules for ${slug}. Applies only to future purchases.`)
      await load()
    } catch (err) {
      setError(err.message || 'Could not update category settings.')
    } finally {
      setBusy('')
    }
  }

  async function reviewReport(reportId) {
    const f = reportForm[reportId] || { decision: 'dismissed', strike_action: '', resolution_note: '' }
    setBusy(`rep-${reportId}`)
    setError('')
    setNotice('')
    try {
      await api.monetizationAction({
        action: 'admin_review_report',
        report_id: reportId,
        decision: f.decision || 'dismissed',
        strike_action: f.decision === 'dismissed' ? '' : f.strike_action || '',
        resolution_note: String(f.resolution_note || '').trim(),
      })
      setNotice(`Report marked ${f.decision || 'dismissed'}.`)
      await load()
    } catch (err) {
      setError(err.message || 'Could not complete report review.')
    } finally {
      setBusy('')
    }
  }

  async function reviewAppeal(appealId, decision) {
    setBusy(`app-${appealId}`)
    setError('')
    setNotice('')
    try {
      await api.monetizationAction({
        action: 'admin_review_appeal',
        appeal_id: appealId,
        decision,
        admin_note: String(appealNotes[appealId] || '').trim(),
      })
      setNotice(`Appeal ${decision}.`)
      await load()
    } catch (err) {
      setError(err.message || 'Could not review appeal.')
    } finally {
      setBusy('')
    }
  }

  async function refundPurchase(purchase, kind = 'refunded') {
    const label = kind === 'chargeback' ? 'chargeback' : 'refund'
    setBusy(`tx-${purchase.id}`)
    setError('')
    setNotice('')
    try {
      await api.monetizationAction({
        action: 'admin_refund_purchase',
        purchase_id: purchase.id,
        kind,
        reason: `Admin-initiated ${label} on ${purchase.tx_ref}`,
      })
      setNotice(`${fmtNgn(purchase.gross_amount_ngn)} refunded to ^${purchase.buyer_username} and access revoked.`)
      await load()
    } catch (err) {
      setError(err.message || 'Could not process refund.')
    } finally {
      setBusy('')
    }
  }

  async function allocatePools() {
    setBusy('alloc-pool')
    setError('')
    setNotice('')
    try {
      const res = await api.monetizationAction({ action: 'admin_allocate_subscriptions' })
      setNotice(
        res?.pools_allocated
          ? `Allocated ${res.pools_allocated} subscription pool(s) (${fmtNgn(res.distributed_ngn || 0)}).`
          : 'No held subscription pools pending allocation.',
      )
      await load()
    } catch (err) {
      setError(err.message || 'Could not allocate subscription pools.')
    } finally {
      setBusy('')
    }
  }

  function exportCsv() {
    const rows = data?.purchases || []
    const header = [
      'tx_ref',
      'product',
      'buyer',
      'access_model',
      'revenue_class',
      'gross_ngn',
      'commission_bps',
      'platform_fee_ngn',
      'creator_pool_ngn',
      'processing_fee_ngn',
      'status',
      'created_at',
    ]
    const lines = [
      header.map(csvCell).join(','),
      ...rows.map((p) =>
        [
          p.tx_ref,
          p.product_title,
          p.buyer_username,
          p.access_model,
          p.revenue_class,
          p.gross_amount_ngn,
          p.commission_bps,
          p.platform_fee_ngn,
          p.creator_pool_ngn,
          p.processing_fee_ngn ?? 0,
          p.status,
          p.created_at,
        ]
          .map(csvCell)
          .join(','),
      ),
    ]
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `chombutar-monetization-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  if (loading && !data) {
    return <div className="p-6 text-[13px] font-medium text-black/50">Loading monetization console…</div>
  }

  const s = data?.summary || {}

  return (
    <div className="p-4 md:p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Monetization admin sections">
          {SUB_TABS.map(([id, label]) => {
            const active = subTab === id
            const count = id === 'reports' ? openReportsCount : id === 'appeals' ? openAppealsCount : 0
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(id)}
                className={`min-h-10 rounded-lg border px-3 text-[12px] font-bold transition ${
                  active
                    ? 'border-black bg-[#0A13E6] text-white'
                    : 'border-black/15 bg-white text-black/70 hover:border-black'
                }`}
              >
                {label}
                {count > 0 && <span className="ml-1.5 tabular-nums opacity-85">({count})</span>}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy === 'alloc-pool'}
            onClick={allocatePools}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-black/20 bg-white px-3 text-[12px] font-bold text-black hover:border-black disabled:opacity-40"
          >
            Allocate Pools
          </button>
          <button
            type="button"
            onClick={exportCsv}
            disabled={!data?.purchases?.length}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-black/20 bg-white px-3 text-[12px] font-bold text-black hover:border-black disabled:opacity-40"
          >
            <Download size={14} aria-hidden="true" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-black/20 bg-white px-3 text-[12px] font-bold text-black hover:border-black disabled:opacity-40"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] font-medium text-red-700">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-[#E8FFE6] px-3.5 py-2.5 text-[12.5px] font-medium text-[#0A7A00]">
          {notice}
        </div>
      )}

      {subTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              ['Total products', Number(s.total_products || 0).toLocaleString()],
              ['Published', Number(s.published_products || 0).toLocaleString()],
              ['Transactions', Number(s.total_transactions || 0).toLocaleString()],
              ['Gross revenue', fmtNgn(s.gross_revenue_ngn || 0)],
              ['Platform commissions', fmtNgn(s.platform_commissions_ngn || 0)],
              ['Processing fees', fmtNgn(s.processing_fees_ngn || 0)],
              ['Creator earnings', fmtNgn(s.creator_earnings_ngn || 0)],
              ['Subscription revenue', fmtNgn(s.subscription_revenue_ngn || 0)],
              ['Refunds / chargebacks', fmtNgn(s.refunds_ngn || 0)],
              ['Internal views', Number(s.total_views_internal || 0).toLocaleString()],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-black/15 bg-[#FAF8F4] p-3.5">
                <p className="text-[11px] font-semibold text-black/50">{label}</p>
                <p className="mt-1 text-[18px] font-black tracking-tight tabular-nums text-black">{value}</p>
              </div>
            ))}
          </div>
          <p className="text-[12px] text-black/55">
            Monetization ledger entries are strictly isolated from gig escrow and platform engagement fee records. View totals shown here are internal only and never exposed publicly.
          </p>
        </div>
      )}

      {subTab === 'config' && (
        <div className="space-y-3">
          <p className="text-[12.5px] text-black/60">
            Default split is <strong>90% creator / 10% ChombuTar</strong>. Updates apply only to future purchases — historical transactions preserve their original commission snapshot.
          </p>
          <div className="overflow-x-auto rounded-xl border border-black/15">
            <table className="min-w-[780px] w-full text-left text-[12px]">
              <thead>
                <tr className="bg-[#F7F3EB] text-[10.5px] font-bold uppercase tracking-wider text-black/55">
                  <th className="px-3.5 py-2.5">Category</th>
                  <th className="px-3.5 py-2.5">Commission (%)</th>
                  <th className="px-3.5 py-2.5">Min Price (₦)</th>
                  <th className="px-3.5 py-2.5">Max Price (₦)</th>
                  <th className="px-3.5 py-2.5">Enabled</th>
                  <th className="px-3.5 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {(data?.config || []).map((c) => {
                  const d = drafts[c.category_slug] || {}
                  return (
                    <tr key={c.category_slug} className="border-t border-black/10">
                      <td className="px-3.5 py-3">
                        <p className="font-bold text-black">{c.label}</p>
                        <p className="text-[11px] text-black/45">{c.category_slug}</p>
                      </td>
                      <td className="px-3.5 py-3">
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step="0.25"
                          aria-label={`${c.label} commission percent`}
                          value={d.commission_pct ?? ''}
                          onChange={(e) =>
                            setDrafts((cur) => ({
                              ...cur,
                              [c.category_slug]: { ...cur[c.category_slug], commission_pct: e.target.value },
                            }))
                          }
                          className="h-9 w-24 rounded-lg border border-black/20 px-2.5 tabular-nums font-semibold"
                        />
                        <span className="ml-1.5 text-[11px] text-black/45 tabular-nums">
                          ({commissionLabel(Math.round((Number(d.commission_pct) || 0) * 100))})
                        </span>
                      </td>
                      <td className="px-3.5 py-3">
                        <input
                          type="number"
                          min={0}
                          aria-label={`${c.label} minimum price`}
                          value={d.min_price_ngn ?? ''}
                          onChange={(e) =>
                            setDrafts((cur) => ({
                              ...cur,
                              [c.category_slug]: { ...cur[c.category_slug], min_price_ngn: e.target.value },
                            }))
                          }
                          className="h-9 w-28 rounded-lg border border-black/20 px-2.5 tabular-nums"
                        />
                      </td>
                      <td className="px-3.5 py-3">
                        <input
                          type="number"
                          min={0}
                          aria-label={`${c.label} maximum price`}
                          value={d.max_price_ngn ?? ''}
                          onChange={(e) =>
                            setDrafts((cur) => ({
                              ...cur,
                              [c.category_slug]: { ...cur[c.category_slug], max_price_ngn: e.target.value },
                            }))
                          }
                          className="h-9 w-32 rounded-lg border border-black/20 px-2.5 tabular-nums"
                        />
                      </td>
                      <td className="px-3.5 py-3">
                        <input
                          type="checkbox"
                          checked={Boolean(d.enabled)}
                          aria-label={`Enable ${c.label}`}
                          onChange={(e) =>
                            setDrafts((cur) => ({
                              ...cur,
                              [c.category_slug]: { ...cur[c.category_slug], enabled: e.target.checked },
                            }))
                          }
                          className="h-4 w-4 accent-[#0A13E6]"
                        />
                      </td>
                      <td className="px-3.5 py-3">
                        <button
                          type="button"
                          disabled={busy === `cfg-${c.category_slug}`}
                          onClick={() => saveCategory(c.category_slug)}
                          className="min-h-9 rounded-lg border border-black bg-[#0A13E6] px-3.5 text-[11.5px] font-bold text-white hover:bg-black disabled:opacity-40"
                        >
                          Save
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'reports' && (
        <div className="space-y-3">
          {!data?.reports?.length ? (
            <p className="py-8 text-center text-[13px] text-black/50">No copyright reports submitted.</p>
          ) : (
            data.reports.map((r) => {
              const f = reportForm[r.id] || { decision: 'dismissed', strike_action: '', resolution_note: '' }
              const links = Array.isArray(r.evidence_urls) ? r.evidence_urls : []
              return (
                <article key={r.id} className="rounded-xl border border-black/15 bg-white p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <ShieldAlert size={15} className="text-red-600" aria-hidden="true" />
                        <p className="text-[13.5px] font-bold text-black">{r.product_title}</p>
                        <StatusTag status={r.status} />
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-black/55">
                        Reason: <strong>{REASON_LABELS[r.reason_key] || r.reason_key}</strong> · Reporter: ^{r.reporter_username} · Owner: ^{r.owner_username} · {formatDate(r.created_at)}
                      </p>
                    </div>
                  </div>
                  {(r.statement || r.description) && <p className="text-[12.5px] text-black/80">{r.statement || r.description}</p>}
                  {links.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {links.map((raw, i) => {
                        const href = safeHref(raw)
                        return href ? (
                          <a
                            key={href + i}
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11.5px] font-semibold text-[#0A13E6] underline break-all"
                          >
                            Evidence {i + 1}
                          </a>
                        ) : null
                      })}
                    </div>
                  )}
                  {r.status === 'open' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-black/10">
                      <select
                        value={f.decision}
                        aria-label="Review decision"
                        onChange={(e) =>
                          setReportForm((cur) => ({ ...cur, [r.id]: { ...f, decision: e.target.value } }))
                        }
                        className="h-10 rounded-lg border border-black/20 px-2.5 text-[12px] font-semibold"
                      >
                        <option value="dismissed">Dismiss & Release Payouts</option>
                        <option value="restricted">Restrict Product</option>
                        <option value="removed">Remove Product</option>
                      </select>
                      <select
                        value={f.strike_action}
                        disabled={f.decision === 'dismissed'}
                        aria-label="Repeat infringer strike"
                        onChange={(e) =>
                          setReportForm((cur) => ({ ...cur, [r.id]: { ...f, strike_action: e.target.value } }))
                        }
                        className="h-10 rounded-lg border border-black/20 px-2.5 text-[12px] disabled:opacity-40"
                      >
                        <option value="">No strike</option>
                        {Object.entries(STRIKE_LABELS).map(([k, lbl]) => (
                          <option key={k} value={k}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        placeholder="Resolution note…"
                        value={f.resolution_note}
                        onChange={(e) =>
                          setReportForm((cur) => ({ ...cur, [r.id]: { ...f, resolution_note: e.target.value } }))
                        }
                        className="h-10 rounded-lg border border-black/20 px-3 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={busy === `rep-${r.id}`}
                        onClick={() => reviewReport(r.id)}
                        className="min-h-10 rounded-lg border border-black bg-[#0A13E6] px-4 text-[12px] font-bold text-white hover:bg-black disabled:opacity-40"
                      >
                        Apply Decision
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11.5px] text-black/55 border-t border-black/10 pt-2">
                      Resolved: {formatDate(r.reviewed_at)}
                      {r.strike_applied ? ` · Strike: ${STRIKE_LABELS[r.strike_applied] || r.strike_applied}` : ''}
                      {r.resolution_note ? ` · ${r.resolution_note}` : ''}
                    </p>
                  )}
                </article>
              )
            })
          )}
        </div>
      )}

      {subTab === 'appeals' && (
        <div className="space-y-3">
          {!data?.appeals?.length ? (
            <p className="py-8 text-center text-[13px] text-black/50">No creator appeals pending.</p>
          ) : (
            data.appeals.map((a) => (
              <article key={a.id} className="rounded-xl border border-black/15 bg-white p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[13.5px] font-bold text-black">{a.product_title}</p>
                    <p className="text-[11.5px] text-black/55">Appellant: ^{a.appellant_username} · {formatDate(a.created_at)}</p>
                  </div>
                  <StatusTag status={a.status} />
                </div>
                <p className="text-[12.5px] text-black/80">{a.counter_statement}</p>
                {a.status === 'open' && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/10">
                    <input
                      type="text"
                      placeholder="Review note…"
                      value={appealNotes[a.id] || ''}
                      onChange={(e) => setAppealNotes((cur) => ({ ...cur, [a.id]: e.target.value }))}
                      className="h-10 flex-1 min-w-[200px] rounded-lg border border-black/20 px-3 text-[12px]"
                    />
                    <button
                      type="button"
                      disabled={busy === `app-${a.id}`}
                      onClick={() => reviewAppeal(a.id, 'reinstated')}
                      className="min-h-10 rounded-lg border border-emerald-700 bg-[#E8FFE6] px-4 text-[12px] font-bold text-[#0A7A00] disabled:opacity-40"
                    >
                      Reinstate
                    </button>
                    <button
                      type="button"
                      disabled={busy === `app-${a.id}`}
                      onClick={() => reviewAppeal(a.id, 'upheld')}
                      className="min-h-10 rounded-lg border border-red-300 bg-red-50 px-4 text-[12px] font-bold text-red-700 disabled:opacity-40"
                    >
                      Uphold Restriction
                    </button>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {subTab === 'transactions' && (
        <div className="overflow-x-auto rounded-xl border border-black/15">
          {!data?.purchases?.length ? (
            <p className="py-8 text-center text-[13px] text-black/50">No monetization purchases yet.</p>
          ) : (
            <table className="min-w-[960px] w-full text-left text-[12px]">
              <thead>
                <tr className="bg-[#F7F3EB] text-[10.5px] font-bold uppercase tracking-wider text-black/55">
                  <th className="px-3.5 py-2.5">Reference</th>
                  <th className="px-3.5 py-2.5">Product</th>
                  <th className="px-3.5 py-2.5">Buyer</th>
                  <th className="px-3.5 py-2.5">Class</th>
                  <th className="px-3.5 py-2.5">Gross</th>
                  <th className="px-3.5 py-2.5">Snapshot Split</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5">Action</th>
                </tr>
              </thead>
              <tbody>
                {data.purchases.map((p) => (
                  <tr key={p.id} className="border-t border-black/10">
                    <td className="px-3.5 py-3 font-mono text-[11px] text-black/70">{p.tx_ref}</td>
                    <td className="px-3.5 py-3 font-semibold text-black">{p.product_title}</td>
                    <td className="px-3.5 py-3">^{p.buyer_username}</td>
                    <td className="px-3.5 py-3 capitalize">{String(p.revenue_class || p.access_model).replace(/_/g, ' ')}</td>
                    <td className="px-3.5 py-3 font-bold tabular-nums">{fmtNgn(p.gross_amount_ngn)}</td>
                    <td className="px-3.5 py-3 tabular-nums text-black/65">
                      {commissionLabel(p.commission_bps)}
                    </td>
                    <td className="px-3.5 py-3">
                      <StatusTag status={p.status} />
                    </td>
                    <td className="px-3.5 py-3">
                      {p.status === 'completed' ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy === `tx-${p.id}`}
                            onClick={() => refundPurchase(p, 'refunded')}
                            className="min-h-8 rounded-lg border border-black/20 bg-white px-2.5 text-[11px] font-bold hover:border-black disabled:opacity-40"
                          >
                            Refund
                          </button>
                          <button
                            type="button"
                            disabled={busy === `tx-${p.id}`}
                            onClick={() => refundPurchase(p, 'chargeback')}
                            className="min-h-8 rounded-lg border border-red-200 bg-red-50 px-2.5 text-[11px] font-bold text-red-700 disabled:opacity-40"
                          >
                            Chargeback
                          </button>
                        </div>
                      ) : (
                        <span className="text-black/35">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'products' && (
        <div className="overflow-x-auto rounded-xl border border-black/15">
          {!data?.products?.length ? (
            <p className="py-8 text-center text-[13px] text-black/50">No premium products uploaded yet.</p>
          ) : (
            <table className="min-w-[820px] w-full text-left text-[12px]">
              <thead>
                <tr className="bg-[#F7F3EB] text-[10.5px] font-bold uppercase tracking-wider text-black/55">
                  <th className="px-3.5 py-2.5">Title</th>
                  <th className="px-3.5 py-2.5">Creator</th>
                  <th className="px-3.5 py-2.5">Category</th>
                  <th className="px-3.5 py-2.5">Status</th>
                  <th className="px-3.5 py-2.5">Sales</th>
                  <th className="px-3.5 py-2.5">Gross</th>
                  <th className="px-3.5 py-2.5">Internal Views</th>
                </tr>
              </thead>
              <tbody>
                {data.products.map((p) => (
                  <tr key={p.id} className="border-t border-black/10">
                    <td className="px-3.5 py-3 font-bold text-black">
                      {p.title}
                      {p.payout_frozen && (
                        <span className="ml-2 text-[10.5px] font-bold text-red-600">Payout Frozen</span>
                      )}
                    </td>
                    <td className="px-3.5 py-3">^{p.creator_username}</td>
                    <td className="px-3.5 py-3">{p.category_slug}</td>
                    <td className="px-3.5 py-3">
                      <StatusTag status={p.status} />
                    </td>
                    <td className="px-3.5 py-3 tabular-nums">{p.sales_count}</td>
                    <td className="px-3.5 py-3 font-bold tabular-nums">{fmtNgn(p.gross_ngn)}</td>
                    <td className="px-3.5 py-3 tabular-nums text-black/60">{p.total_views}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'strikes' && (
        <div className="space-y-4">
          <section className="space-y-2">
            <h4 className="text-[13px] font-black text-black">Repeat-infringer strikes</h4>
            {!data?.strikes?.length ? (
              <p className="text-[12.5px] text-black/50">No strikes recorded.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-black/15">
                <table className="min-w-[640px] w-full text-left text-[12px]">
                  <thead>
                    <tr className="bg-[#F7F3EB] text-[10.5px] font-bold uppercase tracking-wider text-black/55">
                      <th className="px-3.5 py-2.5">Creator</th>
                      <th className="px-3.5 py-2.5">Action</th>
                      <th className="px-3.5 py-2.5">Product</th>
                      <th className="px-3.5 py-2.5">Reason</th>
                      <th className="px-3.5 py-2.5">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.strikes.map((st) => (
                      <tr key={st.id} className="border-t border-black/10">
                        <td className="px-3.5 py-2.5 font-semibold">^{st.creator_username}</td>
                        <td className="px-3.5 py-2.5">{STRIKE_LABELS[st.action] || st.action}</td>
                        <td className="px-3.5 py-2.5">{st.product_title || '—'}</td>
                        <td className="px-3.5 py-2.5">{st.reason}</td>
                        <td className="px-3.5 py-2.5 text-black/55">{formatDate(st.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h4 className="text-[13px] font-black text-black">Immutable audit log</h4>
            {!data?.audit_log?.length ? (
              <p className="text-[12.5px] text-black/50">No audit events recorded yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-black/15">
                <table className="min-w-[700px] w-full text-left text-[12px]">
                  <thead>
                    <tr className="bg-[#F7F3EB] text-[10.5px] font-bold uppercase tracking-wider text-black/55">
                      <th className="px-3.5 py-2.5">Event</th>
                      <th className="px-3.5 py-2.5">Actor</th>
                      <th className="px-3.5 py-2.5">Entity</th>
                      <th className="px-3.5 py-2.5">Details</th>
                      <th className="px-3.5 py-2.5">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.audit_log.map((ev) => (
                      <tr key={ev.id} className="border-t border-black/10">
                        <td className="px-3.5 py-2.5 font-semibold text-black">{String(ev.event || '').replace(/_/g, ' ')}</td>
                        <td className="px-3.5 py-2.5">{ev.actor_username ? `^${ev.actor_username}` : 'system'}</td>
                        <td className="px-3.5 py-2.5 capitalize">{ev.entity_type}</td>
                        <td className="px-3.5 py-2.5 max-w-[280px] truncate font-mono text-[10.5px] text-black/55">
                          {JSON.stringify(ev.detail || {})}
                        </td>
                        <td className="px-3.5 py-2.5 text-black/55">{formatDate(ev.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
