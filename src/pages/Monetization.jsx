import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  Film,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react'
import { api, uploadToCloudinary } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { compressImageFile } from '../lib/media.js'
import { commissionLabel, fmtNgn } from '../../shared/monetization.js'
import PremiumProductViewer from '../components/PremiumProductViewer.jsx'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'catalog', label: 'Catalog' },
  { id: 'collaborations', label: 'Collaborations' },
  { id: 'library', label: 'Library' },
  { id: 'copyright', label: 'Copyright & Appeals' },
  { id: 'earnings', label: 'Earnings & Payouts' },
]

function statusTextColor(status) {
  if (['published', 'confirmed', 'completed', 'active', 'settled', 'reinstated', 'released'].includes(status)) {
    return 'text-emerald-700'
  }
  if (['awaiting_collaborators', 'pending', 'open', 'held', 'under_review'].includes(status)) {
    return 'text-amber-700'
  }
  if (['restricted', 'removed', 'disputed', 'refunded', 'chargeback', 'revoked', 'reversed'].includes(status)) {
    return 'text-red-700'
  }
  return 'text-black/60'
}

function downloadCsv(filename, rows) {
  const escape = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`
  const csv = rows.map((row) => row.map(escape).join(',')).join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

function NewProductModal({ open, config, currentUsername, onClose, onCreated }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [categorySlug, setCategorySlug] = useState(config[0]?.category_slug || 'film')
  const [productType, setProductType] = useState('standalone')
  const [posterUrl, setPosterUrl] = useState('')
  const [previewUrl, setPreviewUrl] = useState('')
  const [fullMediaUrl, setFullMediaUrl] = useState('')
  const [priceVideo, setPriceVideo] = useState('1500')
  const [priceMonthly, setPriceMonthly] = useState('')
  const [priceQuarterly, setPriceQuarterly] = useState('')
  const [priceAnnual, setPriceAnnual] = useState('')
  const [showOnShowroom, setShowOnShowroom] = useState(true)
  const [showOnVibes, setShowOnVibes] = useState(true)
  const [ownsRights, setOwnsRights] = useState(false)
  const [notCompany, setNotCompany] = useState(false)
  const [isCollab, setIsCollab] = useState(false)
  const [collaborators, setCollaborators] = useState([
    { username: currentUsername || '', share_percent: '60', is_lead: true },
    { username: '', share_percent: '40', is_lead: false },
  ])
  const [uploading, setUploading] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    setTitle('')
    setDescription('')
    setCategorySlug(config[0]?.category_slug || 'film')
    setProductType('standalone')
    setPosterUrl('')
    setPreviewUrl('')
    setFullMediaUrl('')
    setPriceVideo('1500')
    setPriceMonthly('')
    setPriceQuarterly('')
    setPriceAnnual('')
    setShowOnShowroom(true)
    setShowOnVibes(true)
    setOwnsRights(false)
    setNotCompany(false)
    setIsCollab(false)
    setCollaborators([
      { username: currentUsername || '', share_percent: '60', is_lead: true },
      { username: '', share_percent: '40', is_lead: false },
    ])
    setError('')
    setUploading('')
    setSubmitting(false)
  }, [open, config, currentUsername])

  if (!open) return null

  const activeCategory = config.find((c) => c.category_slug === categorySlug) || config[0]
  const splitTotal = collaborators.reduce((sum, c) => sum + (Number(c.share_percent) || 0), 0)

  const handleUploadFile = async (event, target) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(target)
    setError('')
    try {
      const prepared = file.type?.startsWith('image/') ? await compressImageFile(file) : file
      const uploaded = await uploadToCloudinary(prepared)
      if (target === 'poster') setPosterUrl(uploaded.url)
      else if (target === 'preview') setPreviewUrl(uploaded.url)
      else if (target === 'full') setFullMediaUrl(uploaded.url)
    } catch (err) {
      setError(err?.message || 'Upload failed. You can also paste a verified https:// media URL.')
    } finally {
      setUploading('')
    }
  }

  const handleSubmit = async (e, publish = true) => {
    e.preventDefault()
    if (submitting || uploading) return
    if (!ownsRights || !notCompany) {
      setError('Complete both ownership and individual-creator eligibility declarations.')
      return
    }
    const surfaces = []
    if (showOnShowroom) surfaces.push('showroom')
    if (showOnVibes) surfaces.push('vibes')
    if (!surfaces.length) {
      setError('Select at least one permitted discovery interface (Showroom or Hits & Vibes).')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const payload = {
        action: 'create_product',
        title: title.trim(),
        description: description.trim(),
        category_slug: categorySlug,
        product_type: productType,
        poster_url: posterUrl.trim(),
        preview_url: previewUrl.trim(),
        full_media_url: fullMediaUrl.trim(),
        price_video_ngn: priceVideo ? Number(priceVideo) : null,
        price_sub_monthly_ngn: priceMonthly ? Number(priceMonthly) : null,
        price_sub_quarterly_ngn: priceQuarterly ? Number(priceQuarterly) : null,
        price_sub_annual_ngn: priceAnnual ? Number(priceAnnual) : null,
        discovery_surfaces: surfaces,
        owns_rights: ownsRights,
        not_production_company: notCompany,
        publish,
        collaborators: isCollab ? collaborators : [],
      }
      const res = await api.monetizationAction(payload)
      onCreated?.(res.product)
      onClose?.()
    } catch (err) {
      setError(err?.message || 'Could not create product.')
      setSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="mon-new-title"
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      onClick={() => { if (!submitting) onClose?.() }}
    >
      <div
        className="w-full max-w-[640px] max-h-[92dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border border-black/15 bg-[#F7F3EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 bg-white px-5 py-4">
          <div>
            <h2 id="mon-new-title" className="text-[17px] font-black text-black">New monetised production</h2>
            <p className="text-[12px] text-black/55">
              Active rate: <strong className="text-black tabular-nums">{commissionLabel(activeCategory?.commission_bps)}</strong>
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close creator form"
            className="grid h-9 w-9 place-items-center rounded-full border border-black/15 bg-white text-black/75"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={(e) => handleSubmit(e, true)} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="mp-category" className="text-[12.5px] font-bold text-black">Product category</label>
              <select
                id="mp-category"
                value={categorySlug}
                onChange={(e) => setCategorySlug(e.target.value)}
                className="w-full rounded-xl border border-black/20 bg-white px-3 py-2.5 text-[13px]"
              >
                {config.filter((c) => c.enabled).map((c) => (
                  <option key={c.category_slug} value={c.category_slug}>{c.label}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="mp-type" className="text-[12.5px] font-bold text-black">Structure</label>
              <select
                id="mp-type"
                value={productType}
                onChange={(e) => setProductType(e.target.value)}
                className="w-full rounded-xl border border-black/20 bg-white px-3 py-2.5 text-[13px]"
              >
                <option value="standalone">Standalone film / video</option>
                <option value="series">Series with seasons & episodes</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="mp-title" className="text-[12.5px] font-bold text-black">Production title</label>
            <input
              id="mp-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Lagos Nights — Feature Documentary"
              className="w-full rounded-xl border border-black/20 bg-white px-3 py-2.5 text-[13.5px]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="mp-desc" className="text-[12.5px] font-bold text-black">Synopsis / details</label>
            <textarea
              id="mp-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe what viewers unlock and any included extras…"
              className="w-full rounded-xl border border-black/20 bg-white px-3 py-2 text-[13px]"
            />
          </div>

          {/* Media uploads: poster, private preview clip, protected full video */}
          <div className="space-y-3 border-t border-black/10 pt-3">
            <p className="text-[12.5px] font-bold text-black">Media files</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="mp-poster" className="text-[11.5px] font-semibold text-black/70">Poster image URL</label>
                <div className="flex gap-1.5">
                  <input
                    id="mp-poster"
                    type="url"
                    value={posterUrl}
                    onChange={(e) => setPosterUrl(e.target.value)}
                    placeholder="https://…"
                    className="min-w-0 flex-1 rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[12px]"
                  />
                  <label className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-black/20 bg-white px-2.5 text-[11px] font-bold hover:border-[#0A13E6]">
                    <Upload size={13} aria-hidden="true" />
                    <span>{uploading === 'poster' ? '…' : 'File'}</span>
                    <input type="file" accept="image/*" className="sr-only" onChange={(e) => handleUploadFile(e, 'poster')} />
                  </label>
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="mp-preview" className="text-[11.5px] font-semibold text-black/70">Free preview / trailer clip *</label>
                <div className="flex gap-1.5">
                  <input
                    id="mp-preview"
                    type="url"
                    value={previewUrl}
                    onChange={(e) => setPreviewUrl(e.target.value)}
                    placeholder="https://…"
                    className="min-w-0 flex-1 rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[12px]"
                  />
                  <label className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-black/20 bg-white px-2.5 text-[11px] font-bold hover:border-[#0A13E6]">
                    <Upload size={13} aria-hidden="true" />
                    <span>{uploading === 'preview' ? '…' : 'Video'}</span>
                    <input type="file" accept="video/*" className="sr-only" onChange={(e) => handleUploadFile(e, 'preview')} />
                  </label>
                </div>
              </div>
            </div>

            {productType === 'standalone' && (
              <div className="space-y-1">
                <label htmlFor="mp-full" className="text-[11.5px] font-semibold text-black/70">
                  Protected full production video * <span className="font-normal text-black/45">(never returned publicly)</span>
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="mp-full"
                    type="url"
                    value={fullMediaUrl}
                    onChange={(e) => setFullMediaUrl(e.target.value)}
                    placeholder="https://…"
                    className="min-w-0 flex-1 rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[12px]"
                  />
                  <label className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg border border-black/20 bg-white px-2.5 text-[11px] font-bold hover:border-[#0A13E6]">
                    <Upload size={13} aria-hidden="true" />
                    <span>{uploading === 'full' ? '…' : 'Video'}</span>
                    <input type="file" accept="video/*" className="sr-only" onChange={(e) => handleUploadFile(e, 'full')} />
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* Pricing options */}
          <div className="space-y-2 border-t border-black/10 pt-3">
            <p className="text-[12.5px] font-bold text-black">Pricing (NGN)</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="mp-pvid" className="text-[11px] font-semibold text-black/65">
                  {productType === 'standalone' ? 'Full video *' : 'Full bundle'}
                </label>
                <input
                  id="mp-pvid"
                  type="number"
                  min="100"
                  value={priceVideo}
                  onChange={(e) => setPriceVideo(e.target.value)}
                  className="w-full rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[13px] tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mp-pmo" className="text-[11px] font-semibold text-black/65">Monthly pass</label>
                <input
                  id="mp-pmo"
                  type="number"
                  min="100"
                  placeholder="Optional"
                  value={priceMonthly}
                  onChange={(e) => setPriceMonthly(e.target.value)}
                  className="w-full rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[13px] tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mp-pqt" className="text-[11px] font-semibold text-black/65">Quarterly pass</label>
                <input
                  id="mp-pqt"
                  type="number"
                  min="100"
                  placeholder="Optional"
                  value={priceQuarterly}
                  onChange={(e) => setPriceQuarterly(e.target.value)}
                  className="w-full rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[13px] tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="mp-pan" className="text-[11px] font-semibold text-black/65">Annual pass</label>
                <input
                  id="mp-pan"
                  type="number"
                  min="100"
                  placeholder="Optional"
                  value={priceAnnual}
                  onChange={(e) => setPriceAnnual(e.target.value)}
                  className="w-full rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[13px] tabular-nums"
                />
              </div>
            </div>
          </div>

          {/* Discovery surfaces (Bentofield strictly disallowed) */}
          <div className="space-y-2 border-t border-black/10 pt-3">
            <p className="text-[12.5px] font-bold text-black">Discovery placement</p>
            <div className="flex flex-wrap gap-4 text-[12.5px]">
              <label className="flex items-center gap-2 font-semibold text-black/80">
                <input type="checkbox" checked={showOnShowroom} onChange={(e) => setShowOnShowroom(e.target.checked)} />
                Showroom (permitted)
              </label>
              <label className="flex items-center gap-2 font-semibold text-black/80">
                <input type="checkbox" checked={showOnVibes} onChange={(e) => setShowOnVibes(e.target.checked)} />
                Hits & Vibes (permitted)
              </label>
              <span className="text-black/45">Bentofield: Not permitted</span>
            </div>
          </div>

          {/* Collaborative revenue sharing */}
          <div className="space-y-2 border-t border-black/10 pt-3">
            <label className="flex items-center gap-2 text-[12.5px] font-bold text-black">
              <input type="checkbox" checked={isCollab} onChange={(e) => setIsCollab(e.target.checked)} />
              This is a collaborative production (multiple creators share revenue)
            </label>
            {isCollab && (
              <div className="space-y-2 pt-1">
                <p className="text-[11.5px] text-black/55">
                  All declared collaborators must confirm their share before publishing. Total must equal 100% (currently <strong className="tabular-nums">{splitTotal.toFixed(1)}%</strong>).
                </p>
                {collaborators.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={c.username}
                      disabled={c.is_lead}
                      onChange={(e) => setCollaborators((prev) => prev.map((row, i) => (i === idx ? { ...row, username: e.target.value } : row)))}
                      placeholder={c.is_lead ? 'Lead publisher' : 'Collaborator username'}
                      className="min-w-0 flex-1 rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[12.5px] disabled:bg-black/[0.04]"
                    />
                    <input
                      type="number"
                      min="1"
                      max="99"
                      step="0.1"
                      value={c.share_percent}
                      onChange={(e) => setCollaborators((prev) => prev.map((row, i) => (i === idx ? { ...row, share_percent: e.target.value } : row)))}
                      className="w-24 rounded-lg border border-black/20 bg-white px-2.5 py-2 text-[12.5px] tabular-nums"
                    />
                    <span className="text-[12px] text-black/55">%</span>
                    {!c.is_lead && (
                      <button
                        type="button"
                        onClick={() => setCollaborators((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remove collaborator"
                        className="grid h-8 w-8 place-items-center rounded-full text-black/50 hover:bg-black/[0.06] hover:text-red-600"
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setCollaborators((prev) => [...prev, { username: '', share_percent: '10', is_lead: false }])}
                  className="text-[12px] font-bold text-[#0A13E6] hover:underline"
                >
                  + Add collaborator
                </button>
              </div>
            )}
          </div>

          {/* Ownership & eligibility attestations */}
          <div className="space-y-2 border-t border-black/10 pt-3 text-[12.5px]">
            <label className="flex items-start gap-2 text-black/80">
              <input type="checkbox" className="mt-0.5" checked={ownsRights} onChange={(e) => setOwnsRights(e.target.checked)} />
              <span>I confirm I am an original creator with the ownership and commercialisation rights to this work (no third-party re-uploads).</span>
            </label>
            <label className="flex items-start gap-2 text-black/80">
              <input type="checkbox" className="mt-0.5" checked={notCompany} onChange={(e) => setNotCompany(e.target.checked)} />
              <span>I am publishing as an individual ChombuTar subscriber, not as a third-party production company.</span>
            </label>
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={submitting || Boolean(uploading)}
              onClick={(e) => handleSubmit(e, false)}
              className="min-h-10 rounded-full border border-black/20 bg-white px-4 text-[12.5px] font-bold text-black/80 hover:bg-black/[0.04]"
            >
              Save draft
            </button>
            <button
              type="submit"
              disabled={submitting || Boolean(uploading)}
              className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12.5px] font-bold text-white hover:bg-black disabled:opacity-60"
            >
              {submitting ? 'Saving…' : isCollab ? 'Submit for confirmation' : 'Publish product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function Monetization() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const initialTab = searchParams.get('tab')
  const [tab, setTab] = useState(TABS.some((t) => t.id === initialTab) ? initialTab : 'overview')
  const [dashboard, setDashboard] = useState(null)
  const [library, setLibrary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [viewerTarget, setViewerTarget] = useState(null)
  const [seasonDraft, setSeasonDraft] = useState(null)
  const [episodeDraft, setEpisodeDraft] = useState(null)
  const [appealDraft, setAppealDraft] = useState(null)

  const notify = useCallback((msg) => {
    setToast(msg)
    setTimeout(() => setToast(''), 3200)
  }, [])

  const selectTab = (nextTab) => {
    setTab(nextTab)
    const next = new URLSearchParams(searchParams)
    next.set('tab', nextTab)
    setSearchParams(next, { replace: true })
  }

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [dashRes, libRes] = await Promise.all([
        api.getMonetizationDashboard(),
        api.getMonetizationLibrary(),
      ])
      setDashboard(dashRes)
      setLibrary(libRes)
    } catch (err) {
      setError(err?.message || 'Could not load Monetization.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadAll()
  }, [loadAll])

  const summary = dashboard?.summary || {}
  const pendingCollabCount = useMemo(
    () => (dashboard?.collaborations || []).filter((c) => c.status === 'pending').length,
    [dashboard],
  )

  const handleTogglePublish = async (product) => {
    try {
      await api.monetizationAction({
        action: 'toggle_publish',
        product_id: product.id,
        publish: product.status !== 'published',
      })
      notify(product.status === 'published' ? 'Product unpublished.' : 'Product published.')
      await loadAll()
    } catch (err) {
      notify(err?.message || 'Could not update status.')
    }
  }

  const handleCollabRespond = async (collabId, decision) => {
    try {
      const res = await api.monetizationAction({ action: 'collab_respond', collaborator_id: collabId, decision })
      notify(
        decision === 'confirm'
          ? res.product_status === 'published'
            ? 'Confirmed! All collaborators agreed and the production is now published.'
            : 'Revenue share confirmed.'
          : 'Dispute recorded. Payouts are frozen pending review.',
      )
      await loadAll()
    } catch (err) {
      notify(err?.message || 'Could not save response.')
    }
  }

  const handleAddSeason = async (e) => {
    e.preventDefault()
    if (!seasonDraft) return
    try {
      await api.monetizationAction({
        action: 'add_season',
        product_id: seasonDraft.productId,
        season_number: Number(seasonDraft.seasonNumber || 1),
        title: seasonDraft.title,
        price_season_ngn: seasonDraft.price ? Number(seasonDraft.price) : null,
      })
      setSeasonDraft(null)
      notify('Season added.')
      await loadAll()
    } catch (err) {
      notify(err?.message || 'Could not add season.')
    }
  }

  const handleAddEpisode = async (e) => {
    e.preventDefault()
    if (!episodeDraft) return
    try {
      await api.monetizationAction({
        action: 'add_episode',
        product_id: episodeDraft.productId,
        season_id: episodeDraft.seasonId,
        episode_number: Number(episodeDraft.episodeNumber || 1),
        title: episodeDraft.title,
        preview_url: episodeDraft.previewUrl,
        full_media_url: episodeDraft.fullMediaUrl,
        price_episode_ngn: episodeDraft.price ? Number(episodeDraft.price) : null,
      })
      setEpisodeDraft(null)
      notify('Episode added.')
      await loadAll()
    } catch (err) {
      notify(err?.message || 'Could not add episode.')
    }
  }

  const handleSubmitAppeal = async (e) => {
    e.preventDefault()
    if (!appealDraft) return
    try {
      await api.monetizationAction({
        action: 'copyright_appeal',
        report_id: appealDraft.reportId,
        counter_statement: appealDraft.statement,
        evidence_urls: appealDraft.evidence.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean),
      })
      setAppealDraft(null)
      notify('Counter-notification submitted for review.')
      await loadAll()
    } catch (err) {
      notify(err?.message || 'Could not submit appeal.')
    }
  }

  const exportRevenueCsv = () => {
    const rows = [
      ['Date', 'Product', 'Type', 'Amount (NGN)', 'Share (%)', 'Status', 'Note'],
      ...(dashboard?.ledger || []).map((row) => [
        new Date(row.created_at).toISOString(),
        row.product_title,
        row.entry_type,
        row.amount_ngn,
        (Number(row.share_bps || 0) / 100).toFixed(2),
        row.status,
        row.note,
      ]),
    ]
    downloadCsv('chombutar-monetization-ledger.csv', rows)
  }

  return (
    <main className="mx-auto max-w-[1160px] space-y-5 pb-16">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-black/10 pb-4">
        <div className="space-y-1">
          <Link to="/explore" className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline">
            <ArrowLeft size={14} aria-hidden="true" />
            Explore
          </Link>
          <h1 className="text-[24px] font-black tracking-tight text-black sm:text-[28px]">Monetization</h1>
          <p className="text-[13px] text-black/60">
            Commercialise original productions, manage collaborator splits, and track private performance. Public view counts remain hidden.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadAll}
            aria-label="Refresh monetization data"
            className="grid h-10 w-10 place-items-center rounded-full border border-black/15 bg-white text-black/70 hover:bg-black/[0.04]"
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex min-h-10 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white hover:bg-black"
          >
            <Plus size={15} aria-hidden="true" />
            <span>New production</span>
          </button>
        </div>
      </header>

      {summary.suspension_status && (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-semibold text-red-700 flex items-center gap-2">
          <ShieldAlert size={16} aria-hidden="true" />
          <span>Your monetization privileges are currently restricted ({summary.suspension_status}). Submit an appeal under Copyright & Appeals.</span>
        </div>
      )}

      {/* Segmented interactive tab bar */}
      <nav aria-label="Monetization sections" className="flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-black/10 pb-0.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => selectTab(t.id)}
            aria-pressed={tab === t.id}
            className={`min-h-10 shrink-0 whitespace-nowrap border-b-2 px-3.5 text-[13px] font-bold transition ${
              tab === t.id
                ? 'border-[#0A13E6] text-[#0A13E6]'
                : 'border-transparent text-black/55 hover:text-black'
            }`}
          >
            {t.label}
            {t.id === 'collaborations' && pendingCollabCount > 0 ? ` (${pendingCollabCount})` : ''}
          </button>
        ))}
      </nav>

      {toast && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[13px] font-semibold text-emerald-800">
          {toast}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] font-semibold text-red-700">
          {error}
        </p>
      )}

      {loading && !dashboard ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div key={idx} className="h-24 rounded-xl border border-black/10 bg-white animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  ['Total sales', summary.total_sales ?? 0],
                  ['Private views', summary.total_views ?? 0],
                  ['Gross revenue', fmtNgn(summary.gross_revenue_ngn)],
                  ['Net earnings', fmtNgn(summary.net_earnings_ngn)],
                  ['ChombuTar commission', fmtNgn(summary.platform_commission_ngn)],
                  ['Held / disputed', fmtNgn(summary.held_balance_ngn)],
                  ['Withdrawable wallet', fmtNgn(summary.withdrawable_balance_ngn)],
                  ['Active productions', summary.total_products ?? 0],
                ].map(([label, val]) => (
                  <div key={label} className="rounded-xl border border-black/10 bg-white p-4">
                    <p className="text-[11.5px] font-semibold text-black/55">{label}</p>
                    <p className="mt-1 text-[22px] font-black tabular-nums text-black">{val}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-black/10 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-[15px] font-black text-black">Current category commission rates</h2>
                  <Link to="/wallet" className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[#0A13E6] hover:underline">
                    <Wallet size={14} aria-hidden="true" />
                    Withdraw from Wallet
                  </Link>
                </div>
                <p className="text-[12.5px] text-black/60">
                  Historical transactions permanently retain the commission rate active when each purchase occurred. Payment processing charges are accounted for separately on Wallet top-ups and withdrawals.
                </p>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-black/10 text-black/50">
                        <th className="py-2 pr-4 font-semibold">Category</th>
                        <th className="py-2 pr-4 font-semibold">Split</th>
                        <th className="py-2 text-right font-semibold">Price guidelines</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/10">
                      {(dashboard?.config || []).map((c) => (
                        <tr key={c.category_slug}>
                          <td className="py-2.5 pr-4 font-semibold text-black">{c.label}</td>
                          <td className="py-2.5 pr-4 tabular-nums text-black/75">{commissionLabel(c.commission_bps)}</td>
                          <td className="py-2.5 text-right tabular-nums text-black/65">
                            {fmtNgn(c.min_price_ngn)} – {fmtNgn(c.max_price_ngn)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* CATALOG */}
          {tab === 'catalog' && (
            <div className="space-y-4">
              {(dashboard?.products || []).length === 0 ? (
                <div className="rounded-xl border border-black/10 bg-white px-6 py-14 text-center space-y-3">
                  <Film size={28} className="mx-auto text-black/30" aria-hidden="true" />
                  <p className="text-[14px] font-bold text-black">No monetised productions yet</p>
                  <p className="text-[12.5px] text-black/55">Upload a film, comedy special, documentary, series, or instructional video to start earning.</p>
                  <button
                    type="button"
                    onClick={() => setCreateOpen(true)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[12.5px] font-bold text-white"
                  >
                    <Plus size={14} aria-hidden="true" />
                    Create first production
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {dashboard.products.map((p) => (
                    <article key={p.id} className="rounded-xl border border-black/10 bg-white p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] font-semibold">
                            <span className={statusTextColor(p.status)}>{p.status.replace(/_/g, ' ')}</span>
                            <span aria-hidden="true" className="text-black/30">·</span>
                            <span className="text-black/60">{p.category_label}</span>
                            <span aria-hidden="true" className="text-black/30">·</span>
                            <span className="text-black/60">{p.product_type}</span>
                            {p.payout_frozen && (
                              <>
                                <span aria-hidden="true" className="text-black/30">·</span>
                                <span className="text-red-600">Payouts held</span>
                              </>
                            )}
                          </div>
                          <h3 className="text-[16px] font-black text-black">{p.title}</h3>
                          <p className="text-[12px] text-black/55 tabular-nums">
                            Private views: {p.private_stats?.total_views ?? 0} · Sales: {p.private_stats?.sales_count ?? 0} · Gross: {fmtNgn(p.private_stats?.gross_ngn)}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setViewerTarget({ productId: p.id, initialProduct: p })}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full border border-black/15 px-3.5 text-[12px] font-bold hover:border-black"
                          >
                            <Eye size={13} aria-hidden="true" />
                            Preview
                          </button>
                          {p.lead_creator_id === user?.id && (
                            <>
                              <button
                                type="button"
                                onClick={() => setSeasonDraft({ productId: p.id, seasonNumber: (p.seasons?.length || 0) + 1, title: '', price: '' })}
                                className="inline-flex min-h-9 items-center gap-1 rounded-full border border-black/15 px-3.5 text-[12px] font-bold hover:border-[#0A13E6]"
                              >
                                + Season
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTogglePublish(p)}
                                className="inline-flex min-h-9 items-center rounded-full bg-black px-3.5 text-[12px] font-bold text-white hover:bg-[#0A13E6]"
                              >
                                {p.status === 'published' ? 'Unpublish' : 'Publish'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Seasons summary & add episode trigger */}
                      {p.seasons?.length > 0 && (
                        <div className="divide-y divide-black/10 border-t border-black/10 pt-2">
                          {p.seasons.map((s) => (
                            <div key={s.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                              <span className="font-semibold text-black">
                                Season {s.season_number}: {s.title} · {s.episodes?.length || 0} ep{s.episodes?.length === 1 ? '' : 's'}
                                {s.price_season_ngn ? ` · ${fmtNgn(s.price_season_ngn)}` : ''}
                              </span>
                              {p.lead_creator_id === user?.id && (
                                <button
                                  type="button"
                                  onClick={() => setEpisodeDraft({ productId: p.id, seasonId: s.id, episodeNumber: (s.episodes?.length || 0) + 1, title: '', previewUrl: '', fullMediaUrl: '', price: '' })}
                                  className="text-[12px] font-bold text-[#0A13E6] hover:underline"
                                >
                                  + Add episode
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* COLLABORATIONS */}
          {tab === 'collaborations' && (
            <div className="rounded-xl border border-black/10 bg-white overflow-hidden">
              {(dashboard?.collaborations || []).length === 0 ? (
                <div className="p-10 text-center space-y-2">
                  <Users size={26} className="mx-auto text-black/30" aria-hidden="true" />
                  <p className="text-[13.5px] font-bold text-black">No collaboration records yet</p>
                  <p className="text-[12px] text-black/55">When you are declared on a joint production, confirm or dispute your split here.</p>
                </div>
              ) : (
                <div className="divide-y divide-black/10">
                  {dashboard.collaborations.map((c) => (
                    <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-[14px] font-bold text-black">{c.product_title}</p>
                        <p className="text-[12px] text-black/60 tabular-nums">
                          Share: <strong>{c.share_percent}%</strong> · Lead: ^{String(c.lead_username || '').replace(/^[@^]+/, '')} ·{' '}
                          <span className={statusTextColor(c.status)}>{c.status}</span>
                        </p>
                      </div>
                      {c.status === 'pending' && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCollabRespond(c.id, 'confirm')}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full bg-emerald-700 px-4 text-[12px] font-bold text-white hover:bg-emerald-800"
                          >
                            <Check size={13} aria-hidden="true" />
                            Confirm share
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCollabRespond(c.id, 'dispute')}
                            className="inline-flex min-h-9 items-center rounded-full border border-red-300 px-3.5 text-[12px] font-bold text-red-700 hover:bg-red-50"
                          >
                            Dispute
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* VIEWER LIBRARY */}
          {tab === 'library' && (
            <div className="space-y-5">
              <section className="rounded-xl border border-black/10 bg-white overflow-hidden">
                <div className="border-b border-black/10 px-4 py-3 flex items-center justify-between">
                  <h2 className="text-[14px] font-black text-black">Active & past subscriptions</h2>
                  <span className="text-[12px] text-black/55 tabular-nums">Wallet: {fmtNgn(library?.wallet_balance)}</span>
                </div>
                {(library?.subscriptions || []).length === 0 ? (
                  <p className="p-6 text-[13px] text-black/55">No series subscriptions yet.</p>
                ) : (
                  <div className="divide-y divide-black/10">
                    {library.subscriptions.map((sub) => (
                      <div key={sub.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]">
                        <div>
                          <p className="font-bold text-black">{sub.product_title}</p>
                          <p className="text-[11.5px] text-black/55 tabular-nums">
                            {sub.period_key} pass · {fmtNgn(sub.amount_ngn)} · Expires {new Date(sub.expires_at).toLocaleDateString()} ·{' '}
                            <span className={statusTextColor(sub.status)}>{sub.status}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setViewerTarget({ productId: sub.product_id })}
                          className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
                        >
                          Open series
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-black/10 bg-white overflow-hidden">
                <div className="border-b border-black/10 px-4 py-3">
                  <h2 className="text-[14px] font-black text-black">Purchase history</h2>
                </div>
                {(library?.purchases || []).length === 0 ? (
                  <p className="p-6 text-[13px] text-black/55">No purchased videos, episodes, or seasons yet. Explore Showroom or Hits & Vibes to discover premium productions.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-black/10 text-black/50">
                          <th className="py-2 px-4 font-semibold">Production</th>
                          <th className="py-2 px-3 font-semibold">Access</th>
                          <th className="py-2 px-3 text-right font-semibold">Paid</th>
                          <th className="py-2 px-3 font-semibold">Status</th>
                          <th className="py-2 px-4 text-right font-semibold">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/10">
                        {library.purchases.map((pu) => (
                          <tr key={pu.id}>
                            <td className="py-2.5 px-4 font-semibold text-black">
                              {pu.product_title}
                              {pu.episode_title ? ` · ${pu.episode_title}` : pu.season_title ? ` · ${pu.season_title}` : ''}
                            </td>
                            <td className="py-2.5 px-3 text-black/65">{pu.access_model.replace(/_/g, ' ')}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-black">{fmtNgn(pu.gross_amount_ngn)}</td>
                            <td className={`py-2.5 px-3 font-semibold ${statusTextColor(pu.status)}`}>{pu.status}</td>
                            <td className="py-2.5 px-4 text-right">
                              {pu.status === 'completed' && (
                                <button
                                  type="button"
                                  onClick={() => setViewerTarget({ productId: pu.product_id, episodeId: pu.episode_id })}
                                  className="text-[12px] font-bold text-[#0A13E6] hover:underline"
                                >
                                  Watch
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {/* COPYRIGHT & APPEALS */}
          {tab === 'copyright' && (
            <div className="rounded-xl border border-black/10 bg-white overflow-hidden">
              {(dashboard?.copyright_notices || []).length === 0 ? (
                <p className="p-8 text-center text-[13px] text-black/55">No copyright complaints or appeals on your productions.</p>
              ) : (
                <div className="divide-y divide-black/10">
                  {dashboard.copyright_notices.map((r) => (
                    <div key={r.id} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-[14px] font-bold text-black">{r.product_title}</p>
                          <p className="text-[11.5px] text-black/60">
                            {r.reason_key.replace(/_/g, ' ')} · <span className={statusTextColor(r.status)}>{r.status}</span>
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAppealDraft({ reportId: r.id, statement: '', evidence: '' })}
                          className="min-h-9 rounded-full border border-black/20 px-3.5 text-[12px] font-bold hover:border-[#0A13E6]"
                        >
                          Submit counter-notice
                        </button>
                      </div>
                      <p className="text-[12.5px] text-black/75">{r.statement}</p>
                      {r.resolution_note && (
                        <p className="text-[12px] text-black/60">Review note: {r.resolution_note}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* EARNINGS & PAYOUTS */}
          {tab === 'earnings' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 bg-white p-4">
                <div className="space-y-0.5">
                  <p className="text-[11.5px] font-semibold text-black/55">Available in ChombuTar Wallet</p>
                  <p className="text-[24px] font-black tabular-nums text-black">{fmtNgn(summary.withdrawable_balance_ngn)}</p>
                  <p className="text-[11.5px] text-black/50 tabular-nums">Held pending review / dispute: {fmtNgn(summary.held_balance_ngn)}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={exportRevenueCsv}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-black/20 px-4 text-[12.5px] font-bold hover:border-black"
                  >
                    <Download size={14} aria-hidden="true" />
                    Export CSV
                  </button>
                  <Link
                    to="/wallet"
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[12.5px] font-bold text-white hover:bg-black"
                  >
                    <Wallet size={14} aria-hidden="true" />
                    Withdraw funds
                  </Link>
                </div>
              </div>

              <section className="rounded-xl border border-black/10 bg-white overflow-hidden">
                <div className="border-b border-black/10 px-4 py-3">
                  <h2 className="text-[14px] font-black text-black">Earnings ledger</h2>
                </div>
                {(dashboard?.ledger || []).length === 0 ? (
                  <p className="p-6 text-[13px] text-black/55">No sales entries recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-black/10 text-black/50">
                          <th className="py-2 px-4 font-semibold">Production</th>
                          <th className="py-2 px-3 font-semibold">Type</th>
                          <th className="py-2 px-3 text-right font-semibold">Share</th>
                          <th className="py-2 px-3 text-right font-semibold">Amount</th>
                          <th className="py-2 px-4 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-black/10">
                        {dashboard.ledger.map((row) => (
                          <tr key={row.id}>
                            <td className="py-2.5 px-4 font-semibold text-black">{row.product_title}</td>
                            <td className="py-2.5 px-3 text-black/65">{row.entry_type.replace(/_/g, ' ')}</td>
                            <td className="py-2.5 px-3 text-right tabular-nums text-black/65">{(Number(row.share_bps || 0) / 100).toFixed(1)}%</td>
                            <td className="py-2.5 px-3 text-right tabular-nums font-bold text-black">{fmtNgn(row.amount_ngn)}</td>
                            <td className={`py-2.5 px-4 font-semibold ${statusTextColor(row.status)}`}>{row.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-black/10 bg-white overflow-hidden">
                <div className="border-b border-black/10 px-4 py-3">
                  <h2 className="text-[14px] font-black text-black">Withdrawal history</h2>
                </div>
                {(dashboard?.withdrawals || []).length === 0 ? (
                  <p className="p-6 text-[13px] text-black/55">No withdrawals recorded yet.</p>
                ) : (
                  <div className="divide-y divide-black/10">
                    {dashboard.withdrawals.map((w) => (
                      <div key={w.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[12.5px]">
                        <span className="text-black/70">{new Date(w.created_at).toLocaleString()}</span>
                        <span className={`font-semibold ${statusTextColor(w.status)}`}>{w.status}</span>
                        <span className="font-bold tabular-nums text-black">{fmtNgn(w.amount)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}

      <NewProductModal
        open={createOpen}
        config={dashboard?.config || []}
        currentUsername={user?.username || ''}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          notify('Production saved.')
          loadAll()
        }}
      />

      {seasonDraft && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4" onClick={() => setSeasonDraft(null)}>
          <form onSubmit={handleAddSeason} onClick={(e) => e.stopPropagation()} className="w-full max-w-[420px] rounded-2xl border border-black/15 bg-white p-5 space-y-3 shadow-xl">
            <h3 className="text-[16px] font-black text-black">Add season</h3>
            <input type="number" min="1" value={seasonDraft.seasonNumber} onChange={(e) => setSeasonDraft({ ...seasonDraft, seasonNumber: e.target.value })} placeholder="Season number" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px] tabular-nums" />
            <input type="text" required value={seasonDraft.title} onChange={(e) => setSeasonDraft({ ...seasonDraft, title: e.target.value })} placeholder="Season title" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px]" />
            <input type="number" min="100" value={seasonDraft.price} onChange={(e) => setSeasonDraft({ ...seasonDraft, price: e.target.value })} placeholder="Season bundle price (NGN, optional)" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px] tabular-nums" />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setSeasonDraft(null)} className="min-h-9 rounded-full border border-black/20 px-4 text-[12px] font-bold">Cancel</button>
              <button type="submit" className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white">Save season</button>
            </div>
          </form>
        </div>
      )}

      {episodeDraft && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4" onClick={() => setEpisodeDraft(null)}>
          <form onSubmit={handleAddEpisode} onClick={(e) => e.stopPropagation()} className="w-full max-w-[440px] rounded-2xl border border-black/15 bg-white p-5 space-y-3 shadow-xl">
            <h3 className="text-[16px] font-black text-black">Add episode</h3>
            <input type="number" min="1" value={episodeDraft.episodeNumber} onChange={(e) => setEpisodeDraft({ ...episodeDraft, episodeNumber: e.target.value })} placeholder="Episode number" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px] tabular-nums" />
            <input type="text" required value={episodeDraft.title} onChange={(e) => setEpisodeDraft({ ...episodeDraft, title: e.target.value })} placeholder="Episode title" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px]" />
            <input type="url" value={episodeDraft.previewUrl} onChange={(e) => setEpisodeDraft({ ...episodeDraft, previewUrl: e.target.value })} placeholder="Preview clip URL (optional)" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[12.5px]" />
            <input type="url" required value={episodeDraft.fullMediaUrl} onChange={(e) => setEpisodeDraft({ ...episodeDraft, fullMediaUrl: e.target.value })} placeholder="Full episode video URL *" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[12.5px]" />
            <input type="number" min="100" value={episodeDraft.price} onChange={(e) => setEpisodeDraft({ ...episodeDraft, price: e.target.value })} placeholder="Individual episode price (NGN, optional)" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px] tabular-nums" />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEpisodeDraft(null)} className="min-h-9 rounded-full border border-black/20 px-4 text-[12px] font-bold">Cancel</button>
              <button type="submit" className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white">Save episode</button>
            </div>
          </form>
        </div>
      )}

      {appealDraft && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[85] flex items-center justify-center bg-black/55 p-4" onClick={() => setAppealDraft(null)}>
          <form onSubmit={handleSubmitAppeal} onClick={(e) => e.stopPropagation()} className="w-full max-w-[460px] rounded-2xl border border-black/15 bg-white p-5 space-y-3 shadow-xl">
            <h3 className="text-[16px] font-black text-black">Submit counter-notification</h3>
            <textarea rows={4} required value={appealDraft.statement} onChange={(e) => setAppealDraft({ ...appealDraft, statement: e.target.value })} placeholder="Explain your ownership rights and why the content should be reinstated…" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[13px]" />
            <textarea rows={2} value={appealDraft.evidence} onChange={(e) => setAppealDraft({ ...appealDraft, evidence: e.target.value })} placeholder="Evidence links (optional, comma or newline separated)" className="w-full rounded-xl border border-black/20 px-3 py-2 text-[12.5px]" />
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setAppealDraft(null)} className="min-h-9 rounded-full border border-black/20 px-4 text-[12px] font-bold">Cancel</button>
              <button type="submit" className="min-h-9 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white">Send appeal</button>
            </div>
          </form>
        </div>
      )}

      {viewerTarget && (
        <PremiumProductViewer
          productId={viewerTarget.productId}
          initialProduct={viewerTarget.initialProduct || null}
          initialEpisodeId={viewerTarget.episodeId || null}
          onClose={() => setViewerTarget(null)}
          onUnlocked={loadAll}
        />
      )}
    </main>
  )
}
