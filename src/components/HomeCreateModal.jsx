import { useEffect, useMemo, useRef, useState } from 'react'
import { ImagePlus, Film, Trash2, Upload, X, Check } from 'lucide-react'
import { api, uploadToCloudinary } from '../lib/api.js'
import { compressImageFile } from '../lib/media.js'
import {
  HOME_CAPTION_MAX,
  HOME_NICHE_MAX,
  HOME_POST_MAX_MEDIA,
  HOME_VIDEO_PREVIEW_SECONDS,
  formatTalentedNiche,
  normalizeNicheInput,
} from '../../shared/homePost.js'
import HomeVideoCover from './HomeVideoCover.jsx'

const ACCEPTED_MEDIA = 'image/jpeg,image/png,image/webp,image/gif,image/avif,video/mp4,video/webm,video/quicktime'

function makeLocalEntry(file) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    file,
    type: file.type?.startsWith('video/') ? 'video' : 'image',
    previewUrl: URL.createObjectURL(file),
  }
}

/**
 * Customized content-creation modal specifically for ChombuTar Home posts.
 * Subscriber-prominent & niche-prominent (no engagement-type selector):
 * - Niche title input with automatic "Talented " prefix
 * - Separate subscriber-selected Niche Cover picture/video (never auto-extracted from post content)
 * - Post content pictures/videos (1–12 items) + optional caption
 */
export default function HomeCreateModal({ open, onClose, onCreated }) {
  const [nicheInput, setNicheInput] = useState('')
  const [coverEntry, setCoverEntry] = useState(null)
  const [postEntries, setPostEntries] = useState([])
  const [caption, setCaption] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [error, setError] = useState('')

  const coverInputRef = useRef(null)
  const postInputRef = useRef(null)
  const urlsRef = useRef(new Set())

  const revokeEntry = (entry) => {
    if (entry?.previewUrl && urlsRef.current.has(entry.previewUrl)) {
      URL.revokeObjectURL(entry.previewUrl)
      urlsRef.current.delete(entry.previewUrl)
    }
  }

  const resetForm = () => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url)
    urlsRef.current.clear()
    setNicheInput('')
    setCoverEntry(null)
    setPostEntries([])
    setCaption('')
    setError('')
    setStatusText('')
    setSubmitting(false)
  }

  // Always reset draft state whenever the modal closes so fields never carry across interfaces.
  useEffect(() => {
    if (!open) resetForm()
  }, [open])

  useEffect(() => () => {
    for (const url of urlsRef.current) URL.revokeObjectURL(url)
    urlsRef.current.clear()
  }, [])

  useEffect(() => {
    if (!open) return undefined
    document.documentElement.classList.add('modal-open')
    document.body.classList.add('modal-open')
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, submitting, onClose])

  const formattedNiche = useMemo(() => formatTalentedNiche(nicheInput), [nicheInput])
  const cleanedNiche = useMemo(() => normalizeNicheInput(nicheInput), [nicheInput])

  if (!open) return null

  const handleSelectCover = (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type?.startsWith('image/') && !file.type?.startsWith('video/')) {
      setError('Choose a photo or video file for your niche cover.')
      return
    }
    if (coverEntry) revokeEntry(coverEntry)
    const entry = makeLocalEntry(file)
    urlsRef.current.add(entry.previewUrl)
    setCoverEntry(entry)
    setError('')
  }

  const handleSelectPostMedia = (event) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (!files.length) return
    const valid = files.filter((file) => file.type?.startsWith('image/') || file.type?.startsWith('video/'))
    if (valid.length !== files.length) {
      setError('Only image and video files can be added to a Home post.')
    } else {
      setError('')
    }
    const remaining = HOME_POST_MAX_MEDIA - postEntries.length
    if (remaining <= 0) {
      setError(`You can upload up to ${HOME_POST_MAX_MEDIA} photos or videos per post.`)
      return
    }
    const added = valid.slice(0, remaining).map((file) => {
      const entry = makeLocalEntry(file)
      urlsRef.current.add(entry.previewUrl)
      return entry
    })
    if (valid.length > remaining) {
      setError(`Added ${added.length} file${added.length === 1 ? '' : 's'} (limit ${HOME_POST_MAX_MEDIA}).`)
    }
    setPostEntries((prev) => [...prev, ...added])
  }

  const removePostEntry = (id) => {
    setPostEntries((prev) => {
      const target = prev.find((item) => item.id === id)
      if (target) revokeEntry(target)
      return prev.filter((item) => item.id !== id)
    })
  }

  const removeCover = () => {
    if (coverEntry) revokeEntry(coverEntry)
    setCoverEntry(null)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (submitting) return
    if (cleanedNiche.length < 2) {
      setError('Enter your niche title (at least 2 characters).')
      return
    }
    if (!coverEntry) {
      setError('Select a cover picture or video specifically for your niche.')
      return
    }
    if (!postEntries.length) {
      setError('Add at least one picture or video for your post content.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      setStatusText('Uploading niche cover…')
      const coverFile = coverEntry.type === 'image' ? await compressImageFile(coverEntry.file) : coverEntry.file
      const uploadedCover = await uploadToCloudinary(coverFile)
      const nicheCoverPayload = {
        url: uploadedCover.url,
        public_id: uploadedCover.public_id || '',
        type: coverEntry.type === 'video' ? 'video' : 'image',
      }

      const uploadedPostMedia = []
      for (let i = 0; i < postEntries.length; i++) {
        const entry = postEntries[i]
        setStatusText(`Uploading post media ${i + 1} of ${postEntries.length}…`)
        const prepared = entry.type === 'image' ? await compressImageFile(entry.file) : entry.file
        const uploaded = await uploadToCloudinary(prepared)
        uploadedPostMedia.push({
          url: uploaded.url,
          public_id: uploaded.public_id || '',
          type: entry.type === 'video' ? 'video' : 'image',
        })
      }

      setStatusText('Publishing to Home…')
      const result = await api.createHomePost({
        niche_title: cleanedNiche,
        niche_cover: nicheCoverPayload,
        post_media: uploadedPostMedia,
        caption: caption.trim(),
      })
      onCreated?.(result.post)
      resetForm()
    } catch (err) {
      setError(err?.message || 'Could not publish your Home post.')
      setSubmitting(false)
      setStatusText('')
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="home-create-title"
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      onClick={() => { if (!submitting) onClose?.() }}
    >
      <div
        className="w-full max-w-[540px] max-h-[92dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-2xl border-t-[1.5px] sm:border-[1.5px] border-black bg-[#F7F3EB] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 px-5 py-4 bg-white">
          <div>
            <h2 id="home-create-title" className="text-[17px] font-black tracking-tight text-black">
              Create Home post
            </h2>
            <p className="text-[12px] text-black/55">
              Appears on Home, your Profile, and Showroom Global View.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close Home post creator"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/15 bg-white text-black/75 hover:bg-black/[0.05] disabled:opacity-50"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* Niche title with automatic "Talented " prefix */}
          <div className="space-y-1.5">
            <label htmlFor="home-niche-title" className="block text-[13px] font-bold text-black">
              Niche title
            </label>
            <div className="flex items-center overflow-hidden rounded-xl border-[1.5px] border-black/20 bg-white focus-within:border-[#0A13E6]">
              <span className="shrink-0 select-none border-r border-black/10 bg-[#E9ECFF] px-3 py-2.5 text-[13px] font-bold text-[#0A13E6]">
                Talented
              </span>
              <input
                id="home-niche-title"
                type="text"
                maxLength={HOME_NICHE_MAX}
                value={nicheInput}
                onChange={(e) => setNicheInput(e.target.value)}
                placeholder="e.g. Fashion Design"
                disabled={submitting}
                className="w-full bg-transparent px-3 py-2.5 text-[14px] text-black placeholder:text-black/35 focus:outline-none"
              />
            </div>
            {formattedNiche ? (
              <p className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0A13E6]">
                <Check size={14} aria-hidden="true" />
                <span>Displays as: {formattedNiche}</span>
              </p>
            ) : (
              <p className="text-[11.5px] text-black/50">
                The &ldquo;Talented&rdquo; prefix is attached automatically.
              </p>
            )}
          </div>

          {/* Explicit niche cover picture / video */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[13px] font-bold text-black">
                Niche cover picture or video
              </label>
              <span className="text-[11px] font-semibold text-black/50">Required</span>
            </div>
            <p className="text-[11.5px] text-black/55">
              Choose a dedicated cover for your niche. Videos auto-play muted for the first {HOME_VIDEO_PREVIEW_SECONDS} seconds. Never auto-extracted from your post content.
            </p>

            <input
              ref={coverInputRef}
              type="file"
              accept={ACCEPTED_MEDIA}
              onChange={handleSelectCover}
              className="sr-only"
              disabled={submitting}
            />

            {coverEntry ? (
              <div className="relative aspect-square w-44 overflow-hidden rounded-xl border-[1.5px] border-black/15 bg-black">
                {coverEntry.type === 'video' ? (
                  <HomeVideoCover
                    src={coverEntry.previewUrl}
                    alt="Niche cover video preview"
                    className="h-full w-full object-cover"
                    previewSeconds={HOME_VIDEO_PREVIEW_SECONDS}
                  />
                ) : (
                  <img
                    src={coverEntry.previewUrl}
                    alt="Niche cover preview"
                    className="h-full w-full object-cover"
                  />
                )}
                <button
                  type="button"
                  onClick={removeCover}
                  disabled={submitting}
                  aria-label="Remove niche cover"
                  className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/70 text-white hover:bg-black"
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2.5 pb-2 pt-5 text-[11px] font-semibold text-white">
                  {coverEntry.type === 'video' ? `${HOME_VIDEO_PREVIEW_SECONDS}s muted preview` : 'Niche cover photo'}
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={submitting}
                onClick={() => coverInputRef.current?.click()}
                className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed border-black/25 bg-white px-4 py-3 text-[13px] font-bold text-black/75 transition hover:border-[#0A13E6] hover:text-[#0A13E6]"
              >
                <ImagePlus size={18} aria-hidden="true" />
                <span>Upload niche cover photo or video</span>
              </button>
            )}
          </div>

          {/* Dedicated post content upload */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[13px] font-bold text-black">
                Post content
              </label>
              <span className="text-[11px] font-semibold text-black/50">
                {postEntries.length} / {HOME_POST_MAX_MEDIA}
              </span>
            </div>
            <p className="text-[11.5px] text-black/55">
              Upload one or more pictures or videos showcasing your work. Tapping your card opens the full post.
            </p>

            <input
              ref={postInputRef}
              type="file"
              accept={ACCEPTED_MEDIA}
              multiple
              onChange={handleSelectPostMedia}
              className="sr-only"
              disabled={submitting}
            />

            {postEntries.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {postEntries.map((entry, idx) => (
                  <div key={entry.id} className="relative aspect-square overflow-hidden rounded-lg border border-black/15 bg-black">
                    {entry.type === 'video' ? (
                      <video
                        src={entry.previewUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <img src={entry.previewUrl} alt={`Post media ${idx + 1}`} className="h-full w-full object-cover" />
                    )}
                    {entry.type === 'video' && (
                      <span className="pointer-events-none absolute left-1.5 bottom-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white flex items-center gap-1">
                        <Film size={10} aria-hidden="true" /> Video
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => removePostEntry(entry.id)}
                      aria-label={`Remove media ${idx + 1}`}
                      className="absolute right-1.5 top-1.5 grid h-7 w-7 place-items-center rounded-full bg-black/70 text-white hover:bg-black"
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {postEntries.length < HOME_POST_MAX_MEDIA && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => postInputRef.current?.click()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-black/20 bg-white px-4 py-2.5 text-[13px] font-bold text-black/80 transition hover:border-[#0A13E6] hover:text-[#0A13E6]"
              >
                <Upload size={16} aria-hidden="true" />
                <span>{postEntries.length ? 'Add more photos or videos' : 'Upload post photos or videos'}</span>
              </button>
            )}
          </div>

          {/* Optional caption */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="home-post-caption" className="text-[13px] font-bold text-black">
                Caption <span className="font-normal text-black/45">(optional)</span>
              </label>
              <span className="text-[11px] text-black/45">{caption.length}/{HOME_CAPTION_MAX}</span>
            </div>
            <textarea
              id="home-post-caption"
              rows={3}
              maxLength={HOME_CAPTION_MAX}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              disabled={submitting}
              placeholder="Share the story behind this showcase…"
              className="w-full rounded-xl border-[1.5px] border-black/20 bg-white px-3 py-2.5 text-[13.5px] text-black placeholder:text-black/35 focus:border-[#0A13E6] focus:outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] font-semibold text-red-700">
              {error}
            </p>
          )}

          {statusText && (
            <p role="status" className="text-[12.5px] font-semibold text-[#0A13E6]">
              {statusText}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 pb-[env(safe-area-inset-bottom)]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-11 rounded-full border border-black/20 bg-white px-5 text-[13px] font-bold text-black/80 hover:bg-black/[0.04] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 rounded-full bg-[#0A13E6] px-6 text-[13px] font-bold text-white shadow-sm hover:bg-black disabled:opacity-60"
            >
              {submitting ? 'Publishing…' : 'Publish post'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
