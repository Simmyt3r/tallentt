import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Flag, Lock, Play, Wallet, X } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { SUBSCRIPTION_PERIODS, fmtNgn } from '../../shared/monetization.js'
import CopyrightReportModal from './CopyrightReportModal.jsx'

function newIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `mon-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
}

/**
 * Reusable Premium Product Viewer modal for Showroom, Hits & Vibes, and Monetization Library.
 * - Unpaid viewers see the private preview clip, price/access options, wallet balance, and Unlock CTA.
 * - Full media URL is never exposed until verified server-side via `/api/monetization?action=playback`.
 * - Public view counts are strictly hidden; private viewing sessions report back quietly for creators/admins.
 */
export default function PremiumProductViewer({ productId, initialProduct = null, initialEpisodeId = null, onClose, onUnlocked }) {
  const { user } = useAuth()
  const [product, setProduct] = useState(initialProduct)
  const [walletBalance, setWalletBalance] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [stream, setStream] = useState(null)
  const [activeEpisodeId, setActiveEpisodeId] = useState(initialEpisodeId || null)
  const [reportOpen, setReportOpen] = useState(false)
  const sessionKeyRef = useRef(`pv_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`)
  const watchedRef = useRef(0)

  const loadDetail = useCallback(async () => {
    if (!productId) return
    setLoading(true)
    setError('')
    try {
      const res = await api.getMonetizationProduct(productId)
      setProduct(res.product)
      setWalletBalance(Number(res.wallet_balance || 0))
    } catch (err) {
      setError(err?.message || 'Could not load this production.')
    } finally {
      setLoading(false)
    }
  }, [productId])

  useEffect(() => {
    loadDetail()
  }, [loadDetail])

  useEffect(() => {
    document.documentElement.classList.add('modal-open')
    document.body.classList.add('modal-open')
    const onKey = (e) => {
      if (e.key === 'Escape' && !reportOpen) onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose, reportOpen])

  const openPlayback = useCallback(async (episodeId = null) => {
    if (!user?.id || !product?.id) return
    setBusy(true)
    setError('')
    try {
      const res = await api.getMonetizationPlayback(product.id, episodeId)
      setStream(res)
      setActiveEpisodeId(episodeId || null)
      watchedRef.current = 0
      sessionKeyRef.current = `full_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
    } catch (err) {
      setError(err?.message || 'Could not start playback.')
    } finally {
      setBusy(false)
    }
  }, [user?.id, product?.id])

  // Auto-open playback if the user already has standalone access or passed an episodeId they own.
  useEffect(() => {
    if (!product || !user?.id || stream) return
    if (initialEpisodeId) {
      const a = product.access || {}
      if (a.is_creator || a.has_series_sub || a.episode_ids?.includes(initialEpisodeId)) {
        openPlayback(initialEpisodeId)
      }
    } else if (product.product_type === 'standalone' && (product.access?.has_video_access || product.access?.is_creator)) {
      openPlayback(null)
    }
  }, [product, user?.id, initialEpisodeId, stream, openPlayback])

  const handlePurchase = async ({ accessModel, amount, seasonId = null, episodeId = null, period = null }) => {
    if (!user?.id) {
      setError('Sign in to unlock premium productions with your ChombuTar Wallet.')
      return
    }
    if (walletBalance < amount) {
      setError(`Your wallet balance is ${fmtNgn(walletBalance)}. Top up at least ${fmtNgn(amount - walletBalance)} to unlock this content.`)
      return
    }
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const res = await api.monetizationAction({
        action: 'purchase',
        product_id: product.id,
        access_model: accessModel,
        season_id: seasonId,
        episode_id: episodeId,
        subscription_period: period,
        idempotency_key: newIdempotencyKey(),
      })
      setNotice('Unlocked successfully! Starting playback…')
      onUnlocked?.(res)
      await loadDetail()
      if (accessModel === 'video') await openPlayback(null)
      else if (accessModel === 'episode' && episodeId) await openPlayback(episodeId)
    } catch (err) {
      setError(err?.message || 'Purchase failed. No funds were deducted.')
    } finally {
      setBusy(false)
    }
  }

  const reportWatchProgress = (event, isPreview) => {
    if (!product?.id) return
    const sec = Math.floor(event.currentTarget.currentTime || 0)
    const dur = Math.floor(event.currentTarget.duration || 0)
    if (sec - watchedRef.current >= 10 || (sec > 0 && watchedRef.current === 0)) {
      watchedRef.current = sec
      api.monetizationAction({
        action: 'view_event',
        product_id: product.id,
        episode_id: activeEpisodeId || null,
        session_key: sessionKeyRef.current,
        watch_seconds: sec,
        duration_seconds: dur,
        is_preview: isPreview,
        source_access: isPreview ? 'preview' : 'paid',
      }).catch(() => {})
    }
  }

  const access = product?.access || {}
  const subPrices = product
    ? SUBSCRIPTION_PERIODS.map((p) => ({
        ...p,
        price: p.key === 'monthly'
          ? product.price_sub_monthly_ngn
          : p.key === 'quarterly'
            ? product.price_sub_quarterly_ngn
            : product.price_sub_annual_ngn,
      })).filter((p) => p.price > 0)
    : []

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={product ? product.title : 'Premium content viewer'}
        className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
        onClick={onClose}
      >
        <div
          className="w-full max-w-[780px] max-h-[94dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-black/15 bg-[#F7F3EB] shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 bg-white px-5 py-3.5">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-black/55">
                {product ? `${product.category_label} · Paid production` : 'Premium production'}
              </p>
              <h2 className="truncate text-[16px] font-black text-black">
                {product?.title || 'Loading…'}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {user?.id && product && (
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  aria-label="Report copyright or piracy"
                  title="Report copyright or piracy"
                  className="grid h-9 w-9 place-items-center rounded-full border border-black/15 bg-white text-black/65 hover:border-red-300 hover:text-red-600"
                >
                  <Flag size={15} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close viewer"
                className="grid h-9 w-9 place-items-center rounded-full border border-black/15 bg-white text-black/75 hover:bg-black/[0.05]"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
            {loading && !product ? (
              <div className="aspect-video rounded-xl bg-black/10 animate-pulse" />
            ) : !product ? (
              <p className="rounded-xl bg-white border border-black/10 p-6 text-center text-[13px] font-semibold text-black/60">
                {error || 'This production is unavailable.'}
              </p>
            ) : (
              <>
                {/* Media viewport: protected full stream when unlocked, free preview clip otherwise */}
                <div
                  className="relative aspect-video w-full overflow-hidden rounded-xl bg-[#0D111A] border border-black/15 select-none"
                  onContextMenu={(e) => e.preventDefault()}
                >
                  {stream?.stream_url ? (
                    <>
                      <video
                        key={stream.stream_url}
                        src={stream.stream_url}
                        poster={product.poster_url || undefined}
                        controls
                        autoPlay
                        playsInline
                        controlsList="nodownload noremoteplayback"
                        disablePictureInPicture
                        onTimeUpdate={(e) => reportWatchProgress(e, false)}
                        className="h-full w-full object-contain bg-black"
                      />
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-3 top-3 rounded bg-black/45 px-2 py-0.5 text-[10px] font-semibold text-white/60"
                      >
                        {stream.watermark}
                      </span>
                    </>
                  ) : product.preview_url ? (
                    <>
                      <video
                        src={product.preview_url}
                        poster={product.poster_url || undefined}
                        controls
                        playsInline
                        controlsList="nodownload"
                        onTimeUpdate={(e) => reportWatchProgress(e, true)}
                        className="h-full w-full object-contain bg-black"
                      />
                      <div className="pointer-events-none absolute left-3 top-3 bg-black/75 px-2.5 py-1 rounded text-[11px] font-bold text-white">
                        Free preview clip
                      </div>
                    </>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-white/65 text-[13px]">
                      Preview unavailable
                    </div>
                  )}
                </div>

                {/* Creator & description (ZERO public view counts) */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-black/65">
                      <span className="font-bold text-black">{product.creator_name}</span>
                      <Link
                        to={`/profile/${encodeURIComponent(product.creator_username)}`}
                        onClick={onClose}
                        className="italic text-[#0A13E6] hover:underline"
                      >
                        ^{product.creator_username}
                      </Link>
                      {product.is_collaborative && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Collaborative production ({product.collaborators?.length || 0} creators)</span>
                        </>
                      )}
                    </div>
                    {product.description && (
                      <p className="text-[13px] leading-relaxed text-black/75 whitespace-pre-wrap break-words">
                        {product.description}
                      </p>
                    )}
                  </div>

                  {user?.id && (
                    <div className="shrink-0 rounded-xl border border-black/10 bg-white px-3.5 py-2 text-right">
                      <p className="text-[11px] text-black/50 flex items-center justify-end gap-1">
                        <Wallet size={12} aria-hidden="true" />
                        Wallet balance
                      </p>
                      <p className="text-[15px] font-black tabular-nums text-black">{fmtNgn(walletBalance)}</p>
                      <Link to="/wallet" onClick={onClose} className="text-[11px] font-bold text-[#0A13E6] hover:underline">
                        Top up via Paystack
                      </Link>
                    </div>
                  )}
                </div>

                {error && (
                  <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-700">
                    {error}
                  </p>
                )}
                {notice && (
                  <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-emerald-800">
                    {notice}
                  </p>
                )}

                {/* Purchase / Access Options */}
                <section aria-label="Access options" className="space-y-3 border-t border-black/10 pt-4">
                  <h3 className="text-[13px] font-black text-black">Access & pricing</h3>

                  {/* Standalone pay-per-video */}
                  {product.product_type === 'standalone' && product.price_video_ngn > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-white p-4">
                      <div>
                        <p className="text-[14px] font-bold text-black">Full production access</p>
                        <p className="text-[12px] text-black/55">One-time wallet purchase · Watch anytime with no extra charge</p>
                      </div>
                      {access.has_video_access || access.is_creator ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openPlayback(null)}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-emerald-700 px-5 text-[13px] font-bold text-white hover:bg-emerald-800"
                        >
                          <Play size={14} fill="currentColor" aria-hidden="true" />
                          <span>{stream && !activeEpisodeId ? 'Playing full video' : 'Watch full video'}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handlePurchase({ accessModel: 'video', amount: product.price_video_ngn })}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white tabular-nums hover:bg-black disabled:opacity-60"
                        >
                          <Lock size={14} aria-hidden="true" />
                          <span>Unlock · {fmtNgn(product.price_video_ngn)}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Series subscription passes (Monthly / Quarterly / Annual) */}
                  {subPrices.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[12px] font-semibold text-black/60">Series access passes</p>
                      {access.has_series_sub && access.active_subscription ? (
                        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-semibold text-emerald-800">
                          <Check size={16} aria-hidden="true" />
                          <span>
                            Active {access.active_subscription.period_key} pass until{' '}
                            {new Date(access.active_subscription.expires_at).toLocaleDateString()}.
                          </span>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          {subPrices.map((p) => (
                            <button
                              key={p.key}
                              type="button"
                              disabled={busy}
                              onClick={() => handlePurchase({ accessModel: 'series_subscription', amount: p.price, period: p.key })}
                              className="flex flex-col items-start gap-1 rounded-xl border border-black/15 bg-white p-3.5 text-left transition hover:border-[#0A13E6] disabled:opacity-60"
                            >
                              <span className="text-[12px] font-bold text-black/70">{p.label}</span>
                              <span className="text-[17px] font-black tabular-nums text-[#0A13E6]">{fmtNgn(p.price)}</span>
                              <span className="text-[11px] text-black/50">{p.days} days full series access</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Seasons & episodes */}
                  {Array.isArray(product.seasons) && product.seasons.length > 0 && (
                    <div className="space-y-3">
                      {product.seasons.map((season) => {
                        const seasonUnlocked = access.is_creator || access.has_series_sub || access.season_ids?.includes(season.id)
                        return (
                          <div key={season.id} className="rounded-xl border border-black/10 bg-white overflow-hidden">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 px-4 py-3 bg-[#FAFAF8]">
                              <div>
                                <p className="text-[13.5px] font-bold text-black">
                                  Season {season.season_number}: {season.title}
                                </p>
                                <p className="text-[11.5px] text-black/55">
                                  {season.episodes?.length || 0} episode{season.episodes?.length === 1 ? '' : 's'}
                                </p>
                              </div>
                              {!seasonUnlocked && season.price_season_ngn > 0 && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handlePurchase({ accessModel: 'season', seasonId: season.id, amount: season.price_season_ngn })}
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white tabular-nums hover:bg-black"
                                >
                                  Buy season · {fmtNgn(season.price_season_ngn)}
                                </button>
                              )}
                              {seasonUnlocked && (
                                <span className="text-[11.5px] font-bold text-emerald-700">Unlocked</span>
                              )}
                            </div>

                            <div className="divide-y divide-black/10">
                              {(season.episodes || []).map((ep) => {
                                const epUnlocked = seasonUnlocked || access.episode_ids?.includes(ep.id)
                                return (
                                  <div key={ep.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-[13px] font-semibold text-black">
                                        Ep {ep.episode_number} · {ep.title}
                                      </p>
                                    </div>
                                    {epUnlocked ? (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => openPlayback(ep.id)}
                                        className="inline-flex min-h-9 items-center gap-1 rounded-full bg-emerald-700 px-3.5 text-[11.5px] font-bold text-white hover:bg-emerald-800"
                                      >
                                        <Play size={12} fill="currentColor" aria-hidden="true" />
                                        Watch
                                      </button>
                                    ) : ep.price_episode_ngn > 0 ? (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => handlePurchase({ accessModel: 'episode', episodeId: ep.id, amount: ep.price_episode_ngn })}
                                        className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#0A13E6] px-3.5 text-[11.5px] font-bold text-[#0A13E6] tabular-nums hover:bg-[#0A13E6] hover:text-white"
                                      >
                                        Unlock · {fmtNgn(ep.price_episode_ngn)}
                                      </button>
                                    ) : (
                                      <span className="text-[11px] text-black/45">Included in season / pass</span>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      </div>

      <CopyrightReportModal
        product={reportOpen ? product : null}
        onClose={() => setReportOpen(false)}
        onSubmitted={() => setNotice('Copyright report submitted. Our review team has been notified.')}
      />
    </>
  )
}
