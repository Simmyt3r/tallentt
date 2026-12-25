import { useCallback, useEffect, useState } from 'react'
import { Check, Loader2, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { api, uploadToCloudinary } from '../lib/api.js'
import { compressImageFile } from '../lib/media.js'
import { ENGAGEMENT_TYPES } from '../../shared/engagementTypes.js'
import { formatTalentedNiche, normalizeNicheInput } from '../../shared/homePost.js'

const MEDIA_OPTIONS = [
  { id: 'avatar', label: 'Profile picture' },
  { id: 'cover_photo', label: 'Cover picture' },
  { id: 'cover_video', label: 'Cover video' },
]

function MediaPickerRow({
  label,
  accept,
  value,
  uploading,
  onUpload,
  onChangeUrl,
  onClear,
  placeholder,
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12px] font-bold text-black/75">{label}</span>
        {value && (
          <button
            type="button"
            onClick={onClear}
            className="text-[11px] font-semibold text-red-700 hover:underline"
          >
            Clear
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="url"
          value={value || ''}
          onChange={(e) => onChangeUrl(e.target.value)}
          placeholder={placeholder}
          className="h-9 min-w-0 flex-1 rounded-lg border border-black/15 bg-white px-3 text-[12px] text-black outline-none focus:border-[#0A13E6]"
        />
        <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3 text-[12px] font-bold text-black/80 transition hover:border-black/40">
          {uploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
          <span>Upload</span>
          <input
            type="file"
            accept={accept}
            disabled={uploading}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) onUpload(file)
            }}
          />
        </label>
      </div>
    </div>
  )
}

/**
 * Self-service manager for:
 * 1. Main Home Card visual (profile picture / cover picture / cover video)
 * 2. Client identity toggle, organisation/display name, and separate Client Home Card media
 * 3. Multiple niches management (auto "Talented " prefix, independent cover media per niche,
 *    optional engagement types, primary fallback, and trending recalculation)
 *
 * Completely optional — never forced during registration.
 */
export default function HomeCardManagerModal({ onClose, onSaved }) {
  const [tab, setTab] = useState('card') // 'card' | 'client' | 'niches'
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingKey, setUploadingKey] = useState('')
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')

  const [settings, setSettings] = useState(null)

  // Main card draft
  const [mainKind, setMainKind] = useState('avatar')
  const [avatarUrl, setAvatarUrl] = useState('')
  const [coverPhotoUrl, setCoverPhotoUrl] = useState('')
  const [coverVideoUrl, setCoverVideoUrl] = useState('')

  // Client identity draft
  const [clientEnabled, setClientEnabled] = useState(false)
  const [clientName, setClientName] = useState('')
  const [clientKind, setClientKind] = useState('avatar')
  const [clientPhotoUrl, setClientPhotoUrl] = useState('')
  const [clientVideoUrl, setClientVideoUrl] = useState('')

  // Niche form draft
  const [editingNicheId, setEditingNicheId] = useState(null)
  const [nicheTitle, setNicheTitle] = useState('')
  const [nicheKind, setNicheKind] = useState('avatar')
  const [nichePhotoUrl, setNichePhotoUrl] = useState('')
  const [nicheVideoUrl, setNicheVideoUrl] = useState('')
  const [nicheEngagements, setNicheEngagements] = useState([])
  const [nichePrimary, setNichePrimary] = useState(false)

  const applySettings = useCallback((data) => {
    setSettings(data)
    const p = data?.profile || {}
    setMainKind(p.preferred_media_kind || 'avatar')
    setAvatarUrl(data?.user?.avatar_url || '')
    setCoverPhotoUrl(p.cover_photo_url || '')
    setCoverVideoUrl(p.cover_video_url || '')
    setClientEnabled(Boolean(p.client_identity_enabled))
    setClientName(p.client_display_name || '')
    setClientKind(p.client_preferred_media_kind || 'avatar')
    setClientPhotoUrl(p.client_cover_photo_url || '')
    setClientVideoUrl(p.client_cover_video_url || '')
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    api
      .getMyHomeIdentity()
      .then((res) => {
        if (active) applySettings(res)
      })
      .catch((err) => {
        if (active) setError(err?.message || 'Could not load your Home Card settings.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [applySettings])

  useEffect(() => {
    document.documentElement.classList.add('modal-open')
    document.body.classList.add('modal-open')
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  const uploadMedia = async (key, file, onUrl, autoKindSetter, nextKind) => {
    setError('')
    setStatusMsg('')
    setUploadingKey(key)
    try {
      const toUpload = file.type.startsWith('image/') ? await compressImageFile(file) : file
      const uploaded = await uploadToCloudinary(toUpload)
      if (!uploaded?.url) throw new Error('Upload succeeded without a media URL.')
      onUrl(uploaded.url)
      if (autoKindSetter && nextKind) autoKindSetter(nextKind)
      setStatusMsg('Uploaded — click Save to apply.')
    } catch (err) {
      setError(err?.message || 'Could not upload file. You can also paste an HTTPS media URL.')
    } finally {
      setUploadingKey('')
    }
  }

  const handleSaveMain = async () => {
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await api.saveHomeCardMedia({
        target: 'main',
        preferred_media_kind: mainKind,
        avatar_url: avatarUrl.trim(),
        cover_photo_url: coverPhotoUrl.trim(),
        cover_video_url: coverVideoUrl.trim(),
        clear_cover_photo: !coverPhotoUrl.trim(),
        clear_cover_video: !coverVideoUrl.trim(),
      })
      applySettings(res)
      setStatusMsg('Home Card saved.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not save Home Card.')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveClient = async () => {
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      await api.toggleClientIdentity({
        enabled: clientEnabled,
        client_display_name: clientName.trim(),
      })
      const res = await api.saveHomeCardMedia({
        target: 'client',
        preferred_media_kind: clientKind,
        cover_photo_url: clientPhotoUrl.trim(),
        cover_video_url: clientVideoUrl.trim(),
        clear_cover_photo: !clientPhotoUrl.trim(),
        clear_cover_video: !clientVideoUrl.trim(),
      })
      applySettings(res)
      setStatusMsg('Client Home Card settings saved.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not save Client identity settings.')
    } finally {
      setSaving(false)
    }
  }

  const resetNicheDraft = () => {
    setEditingNicheId(null)
    setNicheTitle('')
    setNicheKind('avatar')
    setNichePhotoUrl('')
    setNicheVideoUrl('')
    setNicheEngagements([])
    setNichePrimary(false)
  }

  const startEditNiche = (niche) => {
    setEditingNicheId(niche.source === 'niche' ? niche.id : null)
    setNicheTitle(niche.niche_title || '')
    setNicheKind(niche.preferred_media_kind || 'avatar')
    setNichePhotoUrl(niche.cover_photo_url || '')
    setNicheVideoUrl(niche.cover_video_url || '')
    setNicheEngagements(Array.isArray(niche.engagement_types) ? niche.engagement_types : [])
    setNichePrimary(Boolean(niche.is_primary))
    setError('')
    setStatusMsg('')
  }

  const handleSaveNiche = async (e) => {
    e.preventDefault()
    const clean = normalizeNicheInput(nicheTitle)
    if (clean.length < 2) {
      setError('Enter a niche title (at least 2 characters).')
      return
    }
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await api.upsertSubscriberNiche({
        id: editingNicheId || undefined,
        niche_title: clean,
        preferred_media_kind: nicheKind,
        cover_photo_url: nichePhotoUrl.trim(),
        cover_video_url: nicheVideoUrl.trim(),
        clear_cover_photo: !nichePhotoUrl.trim(),
        clear_cover_video: !nicheVideoUrl.trim(),
        engagement_types: nicheEngagements,
        is_primary: nichePrimary,
      })
      applySettings(res)
      resetNicheDraft()
      setStatusMsg('Niche saved.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not save niche.')
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteNiche = async (nicheId) => {
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await api.deleteSubscriberNiche(nicheId)
      applySettings(res)
      if (editingNicheId === nicheId) resetNicheDraft()
      setStatusMsg('Niche removed.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not remove niche.')
    } finally {
      setSaving(false)
    }
  }

  const handleRecalculate = async () => {
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      await api.recalculateTrendingNiches()
      const res = await api.getMyHomeIdentity()
      applySettings(res)
      setStatusMsg('Trending niche refreshed.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not recalculate trending niche.')
    } finally {
      setSaving(false)
    }
  }

  const toggleEngagement = (type) => {
    setNicheEngagements((prev) =>
      prev.includes(type) ? prev.filter((item) => item !== type) : [...prev, type],
    )
  }

  const nichePreview = normalizeNicheInput(nicheTitle)
    ? formatTalentedNiche(nicheTitle)
    : ''

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-card-manager-title"
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-[600px] flex-col overflow-hidden rounded-t-2xl bg-[#F7F3EB] text-black shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-black/10 bg-white px-5 py-4">
          <div className="min-w-0">
            <h2 id="home-card-manager-title" className="text-[16px] font-black text-black">
              Manage Home Card &amp; Niches
            </h2>
            <p className="mt-0.5 text-[12px] text-black/55">
              Your Home Card is generated automatically on signup. Customise its media and niches here.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Home Card manager"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-black/10 text-black/70 transition hover:bg-black/5"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 gap-5 border-b border-black/10 bg-white px-5" role="tablist">
          {[
            { id: 'card', label: 'Home Card' },
            { id: 'client', label: 'Client Home Card' },
            { id: 'niches', label: 'Niches' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => {
                setTab(item.id)
                setError('')
                setStatusMsg('')
              }}
              className={`border-b-2 py-2.5 text-[13px] font-bold transition ${
                tab === item.id
                  ? 'border-[#0A13E6] text-[#0A13E6]'
                  : 'border-transparent text-black/50 hover:text-black'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
              {error}
            </p>
          )}
          {statusMsg && (
            <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[12px] font-semibold text-emerald-800">
              {statusMsg}
            </p>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-[13px] text-black/50">
              <Loader2 size={18} className="mr-2 animate-spin" />
              Loading settings…
            </div>
          ) : tab === 'card' ? (
            <div className="space-y-4">
              {settings?.identities?.length > 0 && (
                <p className="text-[12px] text-black/60">
                  Active Home identities:{' '}
                  <span className="font-bold text-black">
                    {settings.identities.map((id) => id[0].toUpperCase() + id.slice(1)).join(' · ')}
                  </span>
                </p>
              )}

              <fieldset className="space-y-2">
                <legend className="text-[12px] font-bold text-black/75">
                  Display on Home Card
                </legend>
                <div className="flex flex-wrap gap-2">
                  {MEDIA_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMainKind(opt.id)}
                      aria-pressed={mainKind === opt.id}
                      className={`min-h-9 rounded-full border px-3.5 text-[12px] font-bold transition ${
                        mainKind === opt.id
                          ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                          : 'border-black/15 bg-white text-black/75 hover:border-black/40'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <MediaPickerRow
                label="Profile picture"
                accept="image/*"
                value={avatarUrl}
                uploading={uploadingKey === 'avatar'}
                onChangeUrl={setAvatarUrl}
                onClear={() => setAvatarUrl('')}
                placeholder="https://… profile photo"
                onUpload={(file) => uploadMedia('avatar', file, setAvatarUrl, setMainKind, 'avatar')}
              />

              <MediaPickerRow
                label="Cover picture"
                accept="image/*"
                value={coverPhotoUrl}
                uploading={uploadingKey === 'cover_photo'}
                onChangeUrl={setCoverPhotoUrl}
                onClear={() => setCoverPhotoUrl('')}
                placeholder="https://… cover photo"
                onUpload={(file) => uploadMedia('cover_photo', file, setCoverPhotoUrl, setMainKind, 'cover_photo')}
              />

              <MediaPickerRow
                label="Cover video"
                accept="video/*"
                value={coverVideoUrl}
                uploading={uploadingKey === 'cover_video'}
                onChangeUrl={setCoverVideoUrl}
                onClear={() => setCoverVideoUrl('')}
                placeholder="https://… short muted-preview video"
                onUpload={(file) => uploadMedia('cover_video', file, setCoverVideoUrl, setMainKind, 'cover_video')}
              />

              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleSaveMain}
                  disabled={saving}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white transition hover:opacity-95 disabled:opacity-50"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  Save Home Card
                </button>
              </div>
            </div>
          ) : tab === 'client' ? (
            <div className="space-y-4">
              <label className="flex items-start gap-3 rounded-xl border border-black/10 bg-white p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clientEnabled}
                  onChange={(e) => setClientEnabled(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#0A13E6]"
                />
                <span className="text-[13px] leading-snug text-black/85">
                  <strong className="block text-black">Show a Client Home Card in Home</strong>
                  If you also have Talent niches, both cards appear separately and link to your single profile.
                </span>
              </label>

              <div className="space-y-1.5">
                <label htmlFor="client-display-name" className="text-[12px] font-bold text-black/75">
                  Organisation or client display name (optional)
                </label>
                <input
                  id="client-display-name"
                  type="text"
                  maxLength={80}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder={settings?.user?.full_name || 'Your name or registered organisation'}
                  className="h-10 w-full rounded-lg border border-black/15 bg-white px-3 text-[13px] text-black outline-none focus:border-[#0A13E6]"
                />
              </div>

              <fieldset className="space-y-2">
                <legend className="text-[12px] font-bold text-black/75">
                  Client Home Card visual
                </legend>
                <div className="flex flex-wrap gap-2">
                  {MEDIA_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setClientKind(opt.id)}
                      aria-pressed={clientKind === opt.id}
                      className={`min-h-9 rounded-full border px-3.5 text-[12px] font-bold transition ${
                        clientKind === opt.id
                          ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                          : 'border-black/15 bg-white text-black/75 hover:border-black/40'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <MediaPickerRow
                label="Client cover picture"
                accept="image/*"
                value={clientPhotoUrl}
                uploading={uploadingKey === 'client_photo'}
                onChangeUrl={setClientPhotoUrl}
                onClear={() => setClientPhotoUrl('')}
                placeholder="https://… client cover photo"
                onUpload={(file) => uploadMedia('client_photo', file, setClientPhotoUrl, setClientKind, 'cover_photo')}
              />

              <MediaPickerRow
                label="Client cover video"
                accept="video/*"
                value={clientVideoUrl}
                uploading={uploadingKey === 'client_video'}
                onChangeUrl={setClientVideoUrl}
                onClear={() => setClientVideoUrl('')}
                placeholder="https://… client cover video"
                onUpload={(file) => uploadMedia('client_video', file, setClientVideoUrl, setClientKind, 'cover_video')}
              />

              <div className="pt-2">
                <button
                  type="button"
                  onClick={handleSaveClient}
                  disabled={saving}
                  className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white transition hover:opacity-95 disabled:opacity-50"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  Save Client Home Card
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Existing registered niches */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-bold text-black">
                    Registered niches ({settings?.niches?.length || 0})
                  </h3>
                  {(settings?.niches?.length || 0) > 1 && (
                    <button
                      type="button"
                      onClick={handleRecalculate}
                      disabled={saving}
                      className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0A13E6] hover:underline disabled:opacity-50"
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      Refresh trending
                    </button>
                  )}
                </div>

                {!(settings?.niches?.length) ? (
                  <p className="text-[12px] text-black/55">
                    No niches added yet. Optional — without a niche you appear as a Guest or Client.
                  </p>
                ) : (
                  <ul className="divide-y divide-black/10 rounded-xl border border-black/10 bg-white px-3.5">
                    {settings.niches.map((niche) => (
                      <li key={niche.id} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-bold text-black">
                            {niche.display_title}
                          </p>
                          <p className="text-[11px] text-black/55">
                            {niche.is_trending ? 'Currently trending' : niche.is_primary ? 'Primary fallback' : 'Active niche'}
                            {niche.cover_video_url ? ' · Has cover video' : niche.cover_photo_url ? ' · Has cover photo' : ''}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => startEditNiche(niche)}
                            className="text-[12px] font-semibold text-[#0A13E6] hover:underline"
                          >
                            Edit
                          </button>
                          {niche.source === 'niche' && (
                            <button
                              type="button"
                              onClick={() => handleDeleteNiche(niche.id)}
                              disabled={saving}
                              aria-label={`Remove ${niche.display_title}`}
                              className="text-red-700 hover:opacity-80 disabled:opacity-40"
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Add / edit niche form */}
              <form onSubmit={handleSaveNiche} className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[13px] font-black text-black">
                    {editingNicheId ? 'Edit niche' : 'Add a niche'}
                  </h3>
                  {editingNicheId && (
                    <button
                      type="button"
                      onClick={resetNicheDraft}
                      className="text-[12px] font-semibold text-black/55 hover:text-black"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  <label htmlFor="niche-title-input" className="text-[12px] font-bold text-black/75">
                    Niche title
                  </label>
                  <input
                    id="niche-title-input"
                    type="text"
                    maxLength={60}
                    value={nicheTitle}
                    onChange={(e) => setNicheTitle(e.target.value)}
                    placeholder="e.g. Fashion Designer, Cinematographer, Chef"
                    className="h-10 w-full rounded-lg border border-black/15 bg-white px-3 text-[13px] text-black outline-none focus:border-[#0A13E6]"
                  />
                  {nichePreview && (
                    <p className="text-[11px] text-black/55">
                      Displayed as <strong className="text-black">{nichePreview}</strong>
                    </p>
                  )}
                </div>

                <fieldset className="space-y-1.5">
                  <legend className="text-[12px] font-bold text-black/75">
                    Dedicated niche cover visual
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    {MEDIA_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setNicheKind(opt.id)}
                        aria-pressed={nicheKind === opt.id}
                        className={`min-h-8 rounded-full border px-3 text-[11px] font-bold transition ${
                          nicheKind === opt.id
                            ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                            : 'border-black/15 bg-white text-black/75 hover:border-black/40'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </fieldset>

                <MediaPickerRow
                  label="Niche cover picture (optional)"
                  accept="image/*"
                  value={nichePhotoUrl}
                  uploading={uploadingKey === 'niche_photo'}
                  onChangeUrl={setNichePhotoUrl}
                  onClear={() => setNichePhotoUrl('')}
                  placeholder="https://… niche cover photo"
                  onUpload={(file) => uploadMedia('niche_photo', file, setNichePhotoUrl, setNicheKind, 'cover_photo')}
                />

                <MediaPickerRow
                  label="Niche cover video (optional)"
                  accept="video/*"
                  value={nicheVideoUrl}
                  uploading={uploadingKey === 'niche_video'}
                  onChangeUrl={setNicheVideoUrl}
                  onClear={() => setNicheVideoUrl('')}
                  placeholder="https://… niche cover video"
                  onUpload={(file) => uploadMedia('niche_video', file, setNicheVideoUrl, setNicheKind, 'cover_video')}
                />

                <div className="space-y-1.5">
                  <span className="text-[12px] font-bold text-black/75">
                    Engagement opportunities (first type displays with this niche on your Home Card when trending)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {ENGAGEMENT_TYPES.map((type) => {
                      const active = nicheEngagements.includes(type)
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() => toggleEngagement(type)}
                          aria-pressed={active}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                            active
                              ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                              : 'border-black/15 bg-white text-black/70 hover:border-black/40'
                          }`}
                        >
                          {type}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <label className="flex items-center gap-2 text-[12px] text-black/75">
                  <input
                    type="checkbox"
                    checked={nichePrimary}
                    onChange={(e) => setNichePrimary(e.target.checked)}
                    className="h-4 w-4 accent-[#0A13E6]"
                  />
                  Use as primary fallback when signals tie
                </label>

                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white transition hover:opacity-95 disabled:opacity-50"
                >
                  {saving ? <Loader2 size={14} className="animate-spin" /> : editingNicheId ? <Check size={14} /> : <Plus size={14} />}
                  {editingNicheId ? 'Update niche' : 'Add niche'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
