import { useCallback, useEffect, useState } from 'react'
import { Check, Loader2, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import { api, uploadToCloudinary } from '../lib/api.js'
import { compressImageFile } from '../lib/media.js'
import { ENGAGEMENT_TYPES } from '../../shared/engagementTypes.js'
import { formatTalentedNiche, normalizeNicheInput } from '../../shared/homePost.js'

const INDIVIDUAL_IDENTITIES = [
  { id: 'talent', label: 'Talent' },
  { id: 'client', label: 'Client' },
  { id: 'guest', label: 'Guest' },
]

const MEDIA_FILTERS = [
  { id: 'avatar', label: 'Profile Picture', accept: 'image/*', placeholder: 'https://… profile photo URL' },
  { id: 'cover_photo', label: 'Cover Picture', accept: 'image/*', placeholder: 'https://… cover photo URL' },
  { id: 'cover_video', label: 'Cover Video', accept: 'video/*', placeholder: 'https://… short muted-preview video URL' },
]

/**
 * Single shared upload box controlled by three horizontal media filters:
 * Profile Picture · Cover Picture · Cover Video.
 * Switching filters never overwrites another media type's saved file.
 */
function SharedMediaUploadSection({
  title,
  description,
  activeType,
  onTypeChange,
  values,
  onChangeValue,
  uploading,
  onUpload,
  onSave,
  saving,
  saveLabel,
  disabled = false,
}) {
  const [editing, setEditing] = useState(false)
  const meta = MEDIA_FILTERS.find((item) => item.id === activeType) || MEDIA_FILTERS[0]
  const currentValue = values[meta.id] || ''
  const isVideo = meta.id === 'cover_video'

  useEffect(() => {
    setEditing(false)
  }, [activeType])

  return (
    <section className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
      <div className="space-y-0.5">
        <h3 className="text-[13px] font-black text-black">{title}</h3>
        {description && <p className="text-[11.5px] text-black/55">{description}</p>}
      </div>

      {/* Three horizontal media filters controlling one shared upload box */}
      <div className="flex flex-wrap gap-2" role="group" aria-label={`${title} media type`}>
        {MEDIA_FILTERS.map((opt) => {
          const active = activeType === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              onClick={() => onTypeChange(opt.id)}
              aria-pressed={active}
              className={`min-h-8 rounded-full border px-3 text-[11.5px] font-bold transition disabled:opacity-50 ${
                active
                  ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                  : 'border-black/15 bg-white text-black/75 hover:border-black/40'
              }`}
            >
              {opt.label}
            </button>
          )
        })}
      </div>

      {/* One shared upload / preview box */}
      <div className="space-y-2.5 rounded-xl border border-black/10 bg-[#F7F3EB]/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[12px] font-bold text-black/80">{meta.label}</span>
          <div className="flex items-center gap-2">
            {!disabled && (
              <button
                type="button"
                onClick={() => setEditing((v) => !v)}
                className="text-[11.5px] font-bold text-[#0A13E6] hover:underline"
              >
                {editing ? 'Done' : 'Edit'}
              </button>
            )}
            {editing && currentValue && (
              <button
                type="button"
                onClick={() => onChangeValue(meta.id, '')}
                className="text-[11.5px] font-semibold text-red-700 hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Preview */}
        {currentValue ? (
          <div className="overflow-hidden rounded-lg border border-black/10 bg-[#14192A]">
            {isVideo ? (
              <video
                src={currentValue}
                controls
                muted
                playsInline
                className="max-h-44 w-full object-cover"
              />
            ) : (
              <img
                src={currentValue}
                alt={meta.label}
                className={`w-full object-cover ${meta.id === 'avatar' ? 'max-h-36' : 'max-h-44'}`}
              />
            )}
          </div>
        ) : (
          <p className="py-4 text-center text-[11.5px] text-black/45">
            No {meta.label.toLowerCase()} set yet. Select Edit to upload or link a file.
          </p>
        )}

        {editing && !disabled && (
          <div className="flex items-center gap-2 pt-1">
            <input
              type="url"
              value={currentValue}
              onChange={(e) => onChangeValue(meta.id, e.target.value)}
              placeholder={meta.placeholder}
              className="h-9 min-w-0 flex-1 rounded-lg border border-black/15 bg-white px-3 text-[12px] text-black outline-none focus:border-[#0A13E6]"
            />
            <label className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-black/15 bg-white px-3 text-[12px] font-bold text-black/80 transition hover:border-black/40">
              {uploading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
              <span>Upload</span>
              <input
                type="file"
                accept={meta.accept}
                disabled={uploading}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) onUpload(meta.id, file)
                }}
              />
            </label>
          </div>
        )}
      </div>

      {onSave && (
        <button
          type="button"
          onClick={onSave}
          disabled={saving || disabled}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white transition hover:opacity-95 disabled:opacity-50"
        >
          {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
          {saveLabel}
        </button>
      )}
    </section>
  )
}

/**
 * CICR-001 Home Card & Media Management:
 * - Select Home Card: Talent · Client · Guest (individual identities only; never Corporate Accounts)
 * - Select Niche + checkbox "Fix this niche as my preferred Home Card niche"
 * - Separate Add Niche and Edit Niche operations
 * - Two independent upload sections (Dedicated Niche Cover Visual & Home Media Selection),
 *   each with one shared upload box controlled by Profile Picture / Cover Picture / Cover Video.
 */
export default function HomeCardManagerModal({ onClose, onSaved }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [uploadingKey, setUploadingKey] = useState('')
  const [error, setError] = useState('')
  const [statusMsg, setStatusMsg] = useState('')

  const [settings, setSettings] = useState(null)
  const [selectedIdentity, setSelectedIdentity] = useState('talent') // talent | client | guest

  // Home Media Selection (general / client)
  const [homeMediaType, setHomeMediaType] = useState('avatar')
  const [avatarUrl, setAvatarUrl] = useState('')
  const [coverPhotoUrl, setCoverPhotoUrl] = useState('')
  const [coverVideoUrl, setCoverVideoUrl] = useState('')
  const [clientEnabled, setClientEnabled] = useState(false)
  const [clientName, setClientName] = useState('')
  const [clientKind, setClientKind] = useState('avatar')
  const [clientPhotoUrl, setClientPhotoUrl] = useState('')
  const [clientVideoUrl, setClientVideoUrl] = useState('')

  // Niche selection & preferred niche override
  const [selectedNicheId, setSelectedNicheId] = useState('')
  const [fixPreferred, setFixPreferred] = useState(false)
  const [nicheMediaType, setNicheMediaType] = useState('cover_photo')
  const [nichePhotoUrl, setNichePhotoUrl] = useState('')
  const [nicheVideoUrl, setNicheVideoUrl] = useState('')
  const [nicheEngagements, setNicheEngagements] = useState([])

  // Separate Add Niche state
  const [addNicheTitle, setAddNicheTitle] = useState('')

  // Separate Edit Niche state
  const [editNicheTitle, setEditNicheTitle] = useState('')

  const applySettings = useCallback((data) => {
    setSettings(data)
    const p = data?.profile || {}
    setHomeMediaType(p.preferred_media_kind || 'avatar')
    setAvatarUrl(data?.user?.avatar_url || '')
    setCoverPhotoUrl(p.cover_photo_url || '')
    setCoverVideoUrl(p.cover_video_url || '')
    setClientEnabled(Boolean(p.client_identity_enabled))
    setClientName(p.client_display_name || '')
    setClientKind(p.client_preferred_media_kind || 'avatar')
    setClientPhotoUrl(p.client_cover_photo_url || '')
    setClientVideoUrl(p.client_cover_video_url || '')

    const list = Array.isArray(data?.niches) ? data.niches : []
    const preferredId = p.preferred_niche_id ? String(p.preferred_niche_id) : ''
    const nextNiche =
      list.find((n) => preferredId && String(n.id) === preferredId) ||
      list.find((n) => n.is_trending) ||
      list[0] ||
      null
    if (nextNiche) {
      setSelectedNicheId(String(nextNiche.id))
      setEditNicheTitle(nextNiche.niche_title || '')
      setNicheMediaType(nextNiche.preferred_media_kind || 'cover_photo')
      setNichePhotoUrl(nextNiche.cover_photo_url || '')
      setNicheVideoUrl(nextNiche.cover_video_url || '')
      setNicheEngagements(Array.isArray(nextNiche.engagement_types) ? nextNiche.engagement_types : [])
      setFixPreferred(Boolean(preferredId && String(nextNiche.id) === preferredId))
    } else {
      setSelectedNicheId('')
      setEditNicheTitle('')
      setNichePhotoUrl('')
      setNicheVideoUrl('')
      setNicheEngagements([])
      setFixPreferred(false)
    }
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

  const niches = Array.isArray(settings?.niches) ? settings.niches : []
  const activeNiche = niches.find((n) => String(n.id) === String(selectedNicheId)) || null

  const handleSelectNiche = (nicheId) => {
    setSelectedNicheId(nicheId)
    const target = niches.find((n) => String(n.id) === String(nicheId))
    const preferredId = settings?.profile?.preferred_niche_id ? String(settings.profile.preferred_niche_id) : ''
    if (target) {
      setEditNicheTitle(target.niche_title || '')
      setNicheMediaType(target.preferred_media_kind || 'cover_photo')
      setNichePhotoUrl(target.cover_photo_url || '')
      setNicheVideoUrl(target.cover_video_url || '')
      setNicheEngagements(Array.isArray(target.engagement_types) ? target.engagement_types : [])
      setFixPreferred(Boolean(preferredId && String(target.id) === preferredId))
    }
    setError('')
    setStatusMsg('')
  }

  const uploadMedia = async (key, file, onUrl) => {
    setError('')
    setStatusMsg('')
    setUploadingKey(key)
    try {
      const toUpload = file.type.startsWith('image/') ? await compressImageFile(file) : file
      const uploaded = await uploadToCloudinary(toUpload)
      if (!uploaded?.url) throw new Error('Upload succeeded without a media URL.')
      onUrl(uploaded.url)
      setStatusMsg('Uploaded — click Save to apply.')
    } catch (err) {
      setError(err?.message || 'Could not upload file. You can also paste an HTTPS media URL.')
    } finally {
      setUploadingKey('')
    }
  }

  const handleTogglePreferred = async (checked) => {
    setFixPreferred(checked)
    if (!activeNiche || activeNiche.source !== 'niche') return
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await api.saveHomeCardMedia({
        target: 'main',
        preferred_media_kind: homeMediaType,
        preferred_niche_id: checked ? activeNiche.id : null,
      })
      setSettings(res)
      setStatusMsg(checked ? 'Preferred Home Card niche fixed.' : 'Automatic trending niche selection restored.')
      onSaved?.(res)
    } catch (err) {
      setFixPreferred(!checked)
      setError(err?.message || 'Could not update preferred niche.')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveHomeMedia = async () => {
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      if (selectedIdentity === 'client') {
        await api.toggleClientIdentity({
          enabled: clientEnabled,
          client_display_name: clientName.trim(),
        })
        const res = await api.saveHomeCardMedia({
          target: 'client',
          preferred_media_kind: clientKind,
          avatar_url: avatarUrl.trim(),
          cover_photo_url: clientPhotoUrl.trim(),
          cover_video_url: clientVideoUrl.trim(),
          clear_cover_photo: !clientPhotoUrl.trim(),
          clear_cover_video: !clientVideoUrl.trim(),
        })
        applySettings(res)
        setStatusMsg('Client Home Card media saved.')
        onSaved?.(res)
      } else {
        const res = await api.saveHomeCardMedia({
          target: 'main',
          preferred_media_kind: homeMediaType,
          avatar_url: avatarUrl.trim(),
          cover_photo_url: coverPhotoUrl.trim(),
          cover_video_url: coverVideoUrl.trim(),
          clear_cover_photo: !coverPhotoUrl.trim(),
          clear_cover_video: !coverVideoUrl.trim(),
        })
        applySettings(res)
        setStatusMsg('Home Card media saved.')
        onSaved?.(res)
      }
    } catch (err) {
      setError(err?.message || 'Could not save Home Card media.')
    } finally {
      setSaving(false)
    }
  }

  const handleAddNiche = async (e) => {
    e.preventDefault()
    const clean = normalizeNicheInput(addNicheTitle)
    if (clean.length < 2) {
      setError('Enter a niche title (at least 2 characters).')
      return
    }
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await api.upsertSubscriberNiche({
        niche_title: clean,
        preferred_media_kind: 'avatar',
        engagement_types: [],
      })
      applySettings(res)
      setAddNicheTitle('')
      setStatusMsg(`Added ${formatTalentedNiche(clean)}.`)
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not add niche.')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveNicheChanges = async () => {
    if (!activeNiche || activeNiche.source !== 'niche') {
      setError('Select a saved niche to edit.')
      return
    }
    const clean = normalizeNicheInput(editNicheTitle)
    if (clean.length < 2) {
      setError('Enter a niche title (at least 2 characters).')
      return
    }
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      const res = await api.upsertSubscriberNiche({
        id: activeNiche.id,
        niche_title: clean,
        preferred_media_kind: nicheMediaType,
        cover_photo_url: nichePhotoUrl.trim(),
        cover_video_url: nicheVideoUrl.trim(),
        clear_cover_photo: !nichePhotoUrl.trim(),
        clear_cover_video: !nicheVideoUrl.trim(),
        engagement_types: nicheEngagements,
      })
      applySettings(res)
      setStatusMsg('Niche changes saved.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not save niche changes.')
    } finally {
      setSaving(false)
    }
  }

  const handleSaveNicheMedia = async () => {
    if (!activeNiche || activeNiche.source !== 'niche') {
      setError('Add or select a saved niche first.')
      return
    }
    setSaving(true)
    setError('')
    setStatusMsg('')
    try {
      if (nicheMediaType === 'avatar') {
        const res = await api.saveHomeCardMedia({
          target: 'main',
          preferred_media_kind: homeMediaType,
          avatar_url: avatarUrl.trim(),
        })
        setSettings(res)
        setStatusMsg('Profile picture saved.')
        onSaved?.(res)
        return
      }
      const res = await api.upsertSubscriberNiche({
        id: activeNiche.id,
        niche_title: activeNiche.niche_title,
        preferred_media_kind: nicheMediaType,
        cover_photo_url: nichePhotoUrl.trim(),
        cover_video_url: nicheVideoUrl.trim(),
        clear_cover_photo: !nichePhotoUrl.trim(),
        clear_cover_video: !nicheVideoUrl.trim(),
        engagement_types: nicheEngagements,
      })
      applySettings(res)
      setStatusMsg('Dedicated niche cover visual saved.')
      onSaved?.(res)
    } catch (err) {
      setError(err?.message || 'Could not save niche cover visual.')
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

  const addPreview = normalizeNicheInput(addNicheTitle) ? formatTalentedNiche(addNicheTitle) : ''
  const editPreview = normalizeNicheInput(editNicheTitle) ? formatTalentedNiche(editNicheTitle) : ''

  const homeMediaValues =
    selectedIdentity === 'client'
      ? { avatar: avatarUrl, cover_photo: clientPhotoUrl, cover_video: clientVideoUrl }
      : { avatar: avatarUrl, cover_photo: coverPhotoUrl, cover_video: coverVideoUrl }

  const nicheMediaValues = {
    avatar: avatarUrl,
    cover_photo: nichePhotoUrl,
    cover_video: nicheVideoUrl,
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-card-manager-title"
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-t-2xl bg-[#F7F3EB] text-black shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-black/10 bg-white px-5 py-4">
          <div className="min-w-0">
            <h2 id="home-card-manager-title" className="text-[16px] font-black text-black">
              Manage Home Card &amp; Media
            </h2>
            <p className="mt-0.5 text-[12px] text-black/55">
              Personal identities only. Corporate Accounts are managed separately from your profile menu.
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
          ) : (
            <>
              {/* 1. Select Home Card (Individual identities only: Talent, Client, Guest) */}
              <div className="space-y-1.5">
                <label htmlFor="select-home-card" className="block text-[12px] font-bold text-black/80">
                  Select Home Card
                </label>
                <select
                  id="select-home-card"
                  value={selectedIdentity}
                  onChange={(e) => {
                    setSelectedIdentity(e.target.value)
                    setError('')
                    setStatusMsg('')
                  }}
                  className="h-10 w-full rounded-xl border border-black/15 bg-white px-3 text-[13px] font-bold text-black outline-none focus:border-[#0A13E6]"
                >
                  {INDIVIDUAL_IDENTITIES.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Client-specific optional controls */}
              {selectedIdentity === 'client' && (
                <section className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
                  <label className="flex items-start gap-2.5 cursor-pointer text-[12.5px] text-black/85">
                    <input
                      type="checkbox"
                      checked={clientEnabled}
                      onChange={(e) => setClientEnabled(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[#0A13E6]"
                    />
                    <span>
                      <strong className="block text-black">Show a Client Home Card in Home</strong>
                      Both Talent and Client cards remain linked to your single profile.
                    </span>
                  </label>
                  <div className="space-y-1">
                    <label htmlFor="client-display-name" className="text-[12px] font-bold text-black/75">
                      Client display name (optional)
                    </label>
                    <input
                      id="client-display-name"
                      type="text"
                      maxLength={80}
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      placeholder={settings?.user?.full_name || 'Your name'}
                      className="h-9 w-full rounded-lg border border-black/15 bg-white px-3 text-[12.5px] text-black outline-none focus:border-[#0A13E6]"
                    />
                  </div>
                </section>
              )}

              {/* Talent-specific Niche Management */}
              {selectedIdentity === 'talent' && (
                <>
                  {/* Select Niche + Fix preferred niche checkbox */}
                  <section className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="select-niche" className="text-[12px] font-bold text-black/80">
                        Select Niche
                      </label>
                      {niches.length > 1 && (
                        <button
                          type="button"
                          onClick={handleRecalculate}
                          disabled={saving}
                          className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#0A13E6] hover:underline disabled:opacity-50"
                        >
                          <RefreshCw size={12} aria-hidden="true" />
                          Refresh trending
                        </button>
                      )}
                    </div>

                    {niches.length === 0 ? (
                      <p className="text-[12px] text-black/55">
                        No niches registered yet. Use Add Niche below to create your first Talent niche.
                      </p>
                    ) : (
                      <>
                        <select
                          id="select-niche"
                          value={selectedNicheId}
                          onChange={(e) => handleSelectNiche(e.target.value)}
                          className="h-10 w-full rounded-lg border border-black/15 bg-white px-3 text-[13px] font-semibold text-black outline-none focus:border-[#0A13E6]"
                        >
                          {niches.map((niche) => (
                            <option key={niche.id} value={niche.id}>
                              {niche.display_title}
                              {niche.is_trending ? ' (Trending)' : ''}
                            </option>
                          ))}
                        </select>

                        {activeNiche?.source === 'niche' && (
                          <label className="flex items-center gap-2 text-[12px] font-medium text-black/80 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={fixPreferred}
                              onChange={(e) => handleTogglePreferred(e.target.checked)}
                              className="h-4 w-4 accent-[#0A13E6]"
                            />
                            Fix this niche as my preferred Home Card niche
                          </label>
                        )}
                      </>
                    )}
                  </section>

                  {/* Separate Edit Niche section */}
                  {activeNiche?.source === 'niche' && (
                    <section className="space-y-3 rounded-xl border border-black/10 bg-white p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[13px] font-black text-black">Edit Niche</h3>
                        <button
                          type="button"
                          onClick={() => handleDeleteNiche(activeNiche.id)}
                          disabled={saving}
                          aria-label={`Remove ${activeNiche.display_title}`}
                          className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-red-700 hover:underline disabled:opacity-50"
                        >
                          <Trash2 size={13} aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                      <div className="space-y-1">
                        <input
                          type="text"
                          maxLength={60}
                          value={editNicheTitle}
                          onChange={(e) => setEditNicheTitle(e.target.value)}
                          placeholder="Update selected niche title"
                          className="h-9 w-full rounded-lg border border-black/15 bg-white px-3 text-[12.5px] text-black outline-none focus:border-[#0A13E6]"
                        />
                        {editPreview && (
                          <p className="text-[11px] text-black/55">
                            Displayed as <strong className="text-black">{editPreview}</strong>
                          </p>
                        )}
                      </div>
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
                      <button
                        type="button"
                        onClick={handleSaveNicheChanges}
                        disabled={saving}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white transition hover:opacity-95 disabled:opacity-50"
                      >
                        {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                        Save Changes
                      </button>
                    </section>
                  )}

                  {/* Separate Add Niche section */}
                  <form onSubmit={handleAddNiche} className="space-y-2.5 rounded-xl border border-black/10 bg-white p-4">
                    <h3 className="text-[13px] font-black text-black">Add Niche</h3>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        maxLength={60}
                        value={addNicheTitle}
                        onChange={(e) => setAddNicheTitle(e.target.value)}
                        placeholder="e.g. Fashion Designer, Cinematographer, Chef"
                        className="h-9 min-w-0 flex-1 rounded-lg border border-black/15 bg-white px-3 text-[12.5px] text-black outline-none focus:border-[#0A13E6]"
                      />
                      <button
                        type="submit"
                        disabled={saving}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white transition hover:opacity-95 disabled:opacity-50"
                      >
                        {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                        Add Niche
                      </button>
                    </div>
                    {addPreview && (
                      <p className="text-[11px] text-black/55">
                        Will be added as <strong className="text-black">{addPreview}</strong>
                      </p>
                    )}
                  </form>

                  {/* Independent section 1: Dedicated Niche Cover Visual */}
                  <SharedMediaUploadSection
                    title="Dedicated Niche Cover Visual"
                    description="Saved separately for the selected niche. Switching media filters keeps other files intact."
                    activeType={nicheMediaType}
                    onTypeChange={setNicheMediaType}
                    values={nicheMediaValues}
                    onChangeValue={(type, url) => {
                      if (type === 'avatar') setAvatarUrl(url)
                      else if (type === 'cover_photo') setNichePhotoUrl(url)
                      else setNicheVideoUrl(url)
                    }}
                    uploading={uploadingKey === `niche_${nicheMediaType}`}
                    onUpload={(type, file) =>
                      uploadMedia(`niche_${type}`, file, (url) => {
                        if (type === 'avatar') setAvatarUrl(url)
                        else if (type === 'cover_photo') setNichePhotoUrl(url)
                        else setNicheVideoUrl(url)
                      })
                    }
                    onSave={handleSaveNicheMedia}
                    saving={saving}
                    saveLabel="Save Niche Visual"
                    disabled={!activeNiche || activeNiche.source !== 'niche'}
                  />
                </>
              )}

              {/* Independent section 2: Home Media Selection */}
              <SharedMediaUploadSection
                title="Home Media Selection"
                description="General Home Card media saved independently from any niche-specific visual."
                activeType={selectedIdentity === 'client' ? clientKind : homeMediaType}
                onTypeChange={selectedIdentity === 'client' ? setClientKind : setHomeMediaType}
                values={homeMediaValues}
                onChangeValue={(type, url) => {
                  if (type === 'avatar') setAvatarUrl(url)
                  else if (type === 'cover_photo') {
                    if (selectedIdentity === 'client') setClientPhotoUrl(url)
                    else setCoverPhotoUrl(url)
                  } else {
                    if (selectedIdentity === 'client') setClientVideoUrl(url)
                    else setCoverVideoUrl(url)
                  }
                }}
                uploading={uploadingKey === `home_${selectedIdentity === 'client' ? clientKind : homeMediaType}`}
                onUpload={(type, file) =>
                  uploadMedia(`home_${type}`, file, (url) => {
                    if (type === 'avatar') setAvatarUrl(url)
                    else if (type === 'cover_photo') {
                      if (selectedIdentity === 'client') setClientPhotoUrl(url)
                      else setCoverPhotoUrl(url)
                    } else {
                      if (selectedIdentity === 'client') setClientVideoUrl(url)
                      else setCoverVideoUrl(url)
                    }
                  })
                }
                onSave={handleSaveHomeMedia}
                saving={saving}
                saveLabel={selectedIdentity === 'client' ? 'Save Client Home Card' : 'Save Home Card'}
              />
            </>
          )}
        </div>
      </div>
    </div>
  )
}
