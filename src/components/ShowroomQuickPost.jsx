import { useEffect, useRef, useState } from 'react'
import { Clapperboard, ImagePlus, Send, X } from 'lucide-react'
import { api, uploadVibePhoto } from '../lib/api.js'
import { compressImageFile } from '../lib/media.js'
import { cldImage } from '../lib/cloudinary.js'

const MAX_PHOTOS = 10
const MAX_POST_BYTES = 80 * 1024 * 1024
const MAX_POST_CHARS = 10000

/**
 * Slim single-row entry card on the unified mixed feed. Expands inline to
 * publish a Vibe (text + photo/video) or launches the Showroom Showcase modal.
 */
export default function ShowroomQuickPost({ user, onOpenShowcase, onVibePublished, onNotify }) {
  const [expanded, setExpanded] = useState(false)
  const [text, setText] = useState('')
  const [photos, setPhotos] = useState([])
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState('')
  const fileRef = useRef(null)
  const photosRef = useRef([])
  const textareaRef = useRef(null)

  useEffect(() => {
    photosRef.current = photos
  }, [photos])

  useEffect(
    () => () => {
      photosRef.current.forEach((item) => URL.revokeObjectURL(item.preview))
    },
    [],
  )

  useEffect(() => {
    if (expanded) textareaRef.current?.focus()
  }, [expanded])

  if (!user?.id) return null

  const avatarUrl = user.avatar_url || user.avatarUrl
  const initial = String(user.full_name || user.fullName || user.username || 'U').slice(0, 1).toUpperCase()
  const textLimitExceeded = text.length > MAX_POST_CHARS

  function choosePhotos(event) {
    const files = [...(event.target.files || [])]
    event.target.value = ''
    if (!files.length) return
    if (photos.length + files.length > MAX_PHOTOS) {
      setError('This post has reached its attachment limit. Publish it before adding more media.')
      return
    }
    const total = [...photos.map((item) => item.file), ...files].reduce((sum, file) => sum + file.size, 0)
    if (total > MAX_POST_BYTES) {
      setError('Choose up to 80 MB total media per post. Compress large videos or use another post.')
      return
    }
    for (const file of files) {
      const validImage = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) && file.size <= 8 * 1024 * 1024
      const validVideo = ['video/mp4', 'video/webm', 'video/quicktime'].includes(file.type) && file.size <= 20 * 1024 * 1024
      if ((!validImage && !validVideo) || !file.size) {
        setError('Choose a photo up to 8MB or a video up to 20MB.')
        return
      }
    }
    setError('')
    setPhotos((current) => [
      ...current,
      ...files.map((file) => ({
        file,
        id: crypto.randomUUID(),
        preview: URL.createObjectURL(file),
      })),
    ])
  }

  function resetComposer() {
    photos.forEach((item) => URL.revokeObjectURL(item.preview))
    setPhotos([])
    setText('')
    setError('')
    setExpanded(false)
  }

  async function publish(event) {
    event.preventDefault()
    if (publishing || (!text.trim() && !photos.length) || textLimitExceeded) return
    setPublishing(true)
    setError('')
    try {
      const uploads = new Array(photos.length)
      let next = 0
      await Promise.all(
        Array.from({ length: Math.min(3, photos.length) }, async () => {
          while (next < photos.length) {
            const index = next++
            const item = photos[index]
            const file = item.file.type.startsWith('image/') ? await compressImageFile(item.file) : item.file
            uploads[index] = await uploadVibePhoto(file)
          }
        }),
      )
      const result = await api.publishVibe(text.trim(), uploads)
      resetComposer()
      if (result.pending_review) {
        onNotify?.('Uploaded for safety screening. It will appear automatically once approved.')
      } else {
        onNotify?.('Vibe posted to the feed.')
      }
      onVibePublished?.(result)
    } catch (err) {
      setError(err.message || 'Could not publish this Vibe.')
    } finally {
      setPublishing(false)
    }
  }

  if (!expanded) {
    return (
      <div className="-mx-4 sm:mx-0 flex items-center gap-2.5 rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/10 bg-white px-4 py-2.5">
        <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[#0A13E6] text-[13px] font-black text-white">
          {avatarUrl ? (
            <img src={cldImage(avatarUrl, { w: 72, h: 72 })} alt="" className="h-full w-full object-cover" />
          ) : (
            initial
          )}
        </span>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex h-10 min-w-0 flex-1 items-center rounded-full bg-[#F7F3EB] px-4 text-left text-[13px] font-medium text-black/55 transition hover:bg-[#EFE9DC]"
        >
          <span className="truncate">Share a Vibe or quick update…</span>
        </button>
        <button
          type="button"
          onClick={onOpenShowcase}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold text-[#0A13E6] transition hover:bg-[#0A13E6]/10"
        >
          <Clapperboard size={16} aria-hidden="true" />
          <span className="hidden sm:inline">Showcase</span>
        </button>
      </div>
    )
  }

  return (
    <form
      onSubmit={publish}
      aria-label="Share a Vibe"
      className="-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/15 bg-white px-4 py-3.5 sm:p-4 shadow-none sm:shadow-sm"
    >
      <div className="flex gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[#0A13E6] text-[13px] font-black text-white">
          {avatarUrl ? (
            <img src={cldImage(avatarUrl, { w: 72, h: 72 })} alt="" className="h-full w-full object-cover" />
          ) : (
            initial
          )}
        </span>
        <div className="min-w-0 flex-1">
          <label htmlFor="mixed-vibe-text" className="sr-only">
            Say something…
          </label>
          <textarea
            ref={textareaRef}
            id="mixed-vibe-text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={2}
            placeholder="What's happening in your niche?"
            aria-invalid={textLimitExceeded}
            className="block w-full resize-y rounded-xl border-0 bg-[#F7F3EB] px-3 py-2 text-[13px] text-black placeholder:text-black/45 outline-none focus:ring-2 focus:ring-[#0A13E6]"
          />
          {textLimitExceeded && (
            <p role="alert" className="mt-1 text-[12px] font-medium text-red-700">
              This Vibe exceeds the 10,000-character limit. Shorten it before posting.
            </p>
          )}
        </div>
      </div>

      {photos.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {photos.map((item) => (
            <div key={item.id} className="relative">
              {item.file.type.startsWith('video/') ? (
                <video
                  src={item.preview}
                  muted
                  playsInline
                  controls
                  preload="metadata"
                  className="aspect-square w-full rounded-xl bg-black object-contain"
                />
              ) : (
                <img
                  src={item.preview}
                  alt="Photo ready to post"
                  className="aspect-square w-full rounded-xl object-cover"
                />
              )}
              <button
                type="button"
                title="Remove media"
                aria-label="Remove media"
                disabled={publishing}
                onClick={() => {
                  URL.revokeObjectURL(item.preview)
                  setPhotos((current) => current.filter((photo) => photo.id !== item.id))
                  setError('')
                }}
                className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-black/80 text-white"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-[12px] font-medium text-red-700">
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-black/10 pt-2.5">
        <div className="flex items-center gap-1">
          <input
            ref={fileRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
            aria-label="Choose Vibe media"
            className="hidden"
            onChange={choosePhotos}
          />
          <button
            type="button"
            disabled={publishing}
            onClick={() => fileRef.current?.click()}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold text-[#0A13E6] hover:bg-blue-50 disabled:opacity-40"
          >
            <ImagePlus size={17} aria-hidden="true" />
            <span>Media</span>
          </button>
          <button
            type="button"
            disabled={publishing}
            onClick={resetComposer}
            className="inline-flex min-h-10 items-center rounded-full px-3 text-[12px] font-semibold text-black/55 hover:bg-black/5"
          >
            Cancel
          </button>
        </div>
        <button
          type="submit"
          disabled={publishing || (!text.trim() && !photos.length) || textLimitExceeded}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white hover:bg-black disabled:opacity-40"
        >
          <Send size={14} aria-hidden="true" />
          <span>{publishing ? 'Posting…' : 'Post Vibe'}</span>
        </button>
      </div>
    </form>
  )
}
