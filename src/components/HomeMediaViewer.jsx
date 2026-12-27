import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { X, ArrowUpRight, ChevronLeft, ChevronRight, Trash2, ImageOff } from 'lucide-react'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'

/**
 * Full-screen media viewer for Unified Home cards & full Home posts.
 * - For Home posts (`kind === 'home_post'` or `post_media.length > 0`), displays the
 *   complete uploaded post media carousel (full-length videos with controls),
 *   "Talented <Niche>" heading, bold Real name, clickable italic Username, caption,
 *   and owner delete action.
 * - Keeps single-media viewing intact for Showroom / Bentofield / Vibes items.
 */
export default function HomeMediaViewer({
  item,
  onClose,
  onNavigateProfile,
  currentUserId = null,
  onDelete = null,
}) {
  const isHomeCard = Boolean(item && (item.kind === 'home_card' || item.kind === 'subscriber_card'))
  const isHomePost = Boolean(
    !isHomeCard && item && (item.kind === 'home_post' || (Array.isArray(item.post_media) && item.post_media.length > 0)),
  )

  const slides = useMemo(() => {
    if (!item) return []
    if (isHomePost && Array.isArray(item.post_media) && item.post_media.length > 0) {
      return item.post_media.filter((entry) => entry && entry.url)
    }
    if (item.media?.url) return [item.media]
    return []
  }, [item, isHomePost])

  const [activeIndex, setActiveIndex] = useState(0)
  const [mediaFailed, setMediaFailed] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    setActiveIndex(0)
    setMediaFailed(false)
    setDeleteError('')
    setDeleting(false)
  }, [item?.id])

  useEffect(() => {
    setMediaFailed(false)
  }, [activeIndex])

  useEffect(() => {
    if (!item) return undefined
    document.documentElement.classList.add('modal-open')
    document.body.classList.add('modal-open')
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.()
      else if (slides.length > 1 && event.key === 'ArrowRight') {
        setActiveIndex((idx) => (idx + 1) % slides.length)
      } else if (slides.length > 1 && event.key === 'ArrowLeft') {
        setActiveIndex((idx) => (idx - 1 + slides.length) % slides.length)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [item, onClose, slides.length])

  if (!item || slides.length === 0) return null

  const activeMedia = slides[Math.min(activeIndex, slides.length - 1)]
  const isVideo = activeMedia.type === 'video'
  const username = String(item.username || '').replace(/^[@^]+/, '')
  const realName = item.display_name || item.real_name || ''
  const profilePath = item.profile_path || (username ? `/profile/${encodeURIComponent(username)}` : '')
  const imageSrc = cldImage(activeMedia.url, { w: 1400, h: 1400, crop: 'limit' }) || activeMedia.url
  const videoSrc = cldVideo(activeMedia.url) || activeMedia.url
  const posterSrc = isVideo ? (activeMedia.poster_url || cldVideoPoster(activeMedia.url)) : undefined
  const nicheHeading = isHomeCard
    ? (item.identity === 'talent' ? item.trending_niche?.display_title || '' : '')
    : (item.display_niche_title || (isHomePost ? item.title : ''))
  const trendingEngagement = isHomeCard && item.identity === 'talent'
    ? (item.trending_engagement_type || item.trending_niche?.engagement_type || '')
    : ''
  const identityLabel = isHomeCard
    ? (item.identity === 'client' ? 'Client' : item.identity === 'guest' ? 'Guest' : '')
    : ''
  const canDelete = Boolean(isHomePost && onDelete && currentUserId && item.user_id === currentUserId)
  const captionText = isHomeCard ? '' : (isHomePost ? item.caption || '' : item.title || item.body || '')
  const showOpenPostLink = Boolean(!isHomePost && !isHomeCard && item.detail_path)
  const showViewProfileLink = Boolean(isHomeCard && profilePath)

  const handleDelete = async () => {
    if (!canDelete || deleting) return
    if (!window.confirm('Delete this Home post?')) return
    setDeleting(true)
    setDeleteError('')
    try {
      await onDelete(item)
      onClose?.()
    } catch (error) {
      setDeleteError(error?.message || 'Could not delete this post.')
      setDeleting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={nicheHeading ? `${nicheHeading} by ${realName}` : isVideo ? `Video by ${realName}` : `Photo by ${realName}`}
      className="fixed inset-0 z-[80] flex flex-col bg-black/95 text-white"
      onClick={onClose}
    >
      {/* Top bar */}
      <div
        className="flex shrink-0 items-center justify-between gap-3 px-4 py-3"
        style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          {nicheHeading && (
            <p className="truncate text-[12px] font-bold tracking-wide text-[#9AA2FF]">
              {nicheHeading}
            </p>
          )}
          {identityLabel && (
            <p className="truncate text-[11px] font-semibold tracking-wide text-white/65">
              {identityLabel}
            </p>
          )}
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <p className="truncate text-[14px] font-bold not-italic leading-tight text-white">
              {realName}
            </p>
            {username && (
              <Link
                to={profilePath || `/profile/${encodeURIComponent(username)}`}
                onClick={() => {
                  onNavigateProfile?.(item)
                  onClose?.()
                }}
                className="inline-block truncate text-[12px] italic text-white/80 hover:text-white hover:underline"
              >
                ^{username}
              </Link>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canDelete && (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              aria-label="Delete Home post"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-red-500/20 text-red-200 transition hover:bg-red-500/35 disabled:opacity-50"
            >
              <Trash2 size={18} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Media viewport */}
      <div
        className="relative flex flex-1 min-h-0 items-center justify-center p-2 sm:p-6"
        onClick={onClose}
      >
        {slides.length > 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setActiveIndex((idx) => (idx - 1 + slides.length) % slides.length)
            }}
            aria-label="Previous media"
            className="absolute left-3 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white border border-white/20 hover:bg-black/80"
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
        )}

        {mediaFailed ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-col items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-8 py-12 text-center text-white/65"
          >
            <ImageOff size={28} aria-hidden="true" />
            <p className="text-[13px] font-semibold">This media couldn&rsquo;t be loaded.</p>
          </div>
        ) : isVideo ? (
          <video
            key={videoSrc}
            src={videoSrc}
            poster={posterSrc || undefined}
            controls
            autoPlay
            playsInline
            onError={() => setMediaFailed(true)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full rounded-lg bg-black object-contain shadow-2xl"
          />
        ) : (
          <img
            key={imageSrc}
            src={imageSrc}
            alt={nicheHeading || item.title || activeMedia.caption || `Showcase by ${item.real_name}`}
            referrerPolicy="no-referrer"
            onError={() => setMediaFailed(true)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        )}

        {slides.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setActiveIndex((idx) => (idx + 1) % slides.length)
              }}
              aria-label="Next media"
              className="absolute right-3 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white border border-white/20 hover:bg-black/80"
            >
              <ChevronRight size={22} aria-hidden="true" />
            </button>
            <span
              aria-live="polite"
              className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-black/65 px-3 py-1 text-[11px] font-bold text-white"
            >
              {activeIndex + 1} / {slides.length}
            </span>
          </>
        )}
      </div>

      {/* Bottom caption / thumbnails / open source */}
      <div
        className="flex shrink-0 flex-col gap-2.5 border-t border-white/10 px-4 py-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        {slides.length > 1 && (
          <div className="flex items-center justify-center gap-1.5 overflow-x-auto no-scrollbar">
            {slides.map((entry, index) => {
              const thumb = entry.type === 'video'
                ? cldVideoPoster(entry.url, { w: 96, h: 96 })
                : cldImage(entry.url, { w: 96, h: 96, crop: 'fill' }) || entry.url
              const selected = index === activeIndex
              return (
                <button
                  key={`${entry.url}-${index}`}
                  type="button"
                  onClick={() => setActiveIndex(index)}
                  aria-label={`Show media ${index + 1}`}
                  aria-current={selected ? 'true' : undefined}
                  className={`h-11 w-11 shrink-0 overflow-hidden rounded-md border-2 transition ${
                    selected ? 'border-white opacity-100' : 'border-transparent opacity-55 hover:opacity-85'
                  }`}
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      referrerPolicy="no-referrer"
                      onError={(e) => { e.currentTarget.style.display = 'none' }}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="grid h-full w-full place-items-center bg-white/15 text-[10px] font-bold">
                      {index + 1}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            {deleteError && <p role="alert" className="text-[12px] font-semibold text-red-300">{deleteError}</p>}
            {captionText && (
              <p className="line-clamp-3 text-[13px] text-white/90 whitespace-pre-wrap break-words">
                {captionText}
              </p>
            )}
            {isHomeCard && trendingEngagement && (
              <p className="mt-0.5 text-[11px] font-medium text-white/75">
                {trendingEngagement}
              </p>
            )}
            {!isHomePost && !isHomeCard && item.engagement_type && (
              <p className="mt-0.5 text-[11px] font-medium text-white/60">
                {item.engagement_type}
              </p>
            )}
          </div>
          {showOpenPostLink && (
            <Link
              to={item.detail_path}
              onClick={() => {
                onNavigateProfile?.(item)
                onClose?.()
              }}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-bold text-black transition hover:bg-white/90"
            >
              <span>Open post</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          )}
          {showViewProfileLink && (
            <Link
              to={profilePath}
              onClick={() => {
                onNavigateProfile?.(item)
                onClose?.()
              }}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-bold text-black transition hover:bg-white/90"
            >
              <span>View profile</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}
