import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { X, ArrowUpRight } from 'lucide-react'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'

/**
 * Full-screen media viewer for Unified Home cards.
 * Keeps enlarged picture viewing and video playback distinct from profile navigation.
 */
export default function HomeMediaViewer({ item, onClose, onNavigateProfile }) {
  useEffect(() => {
    if (!item) return undefined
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
  }, [item, onClose])

  if (!item?.media?.url) return null

  const isVideo = item.media.type === 'video'
  const username = String(item.username || '').replace(/^[@^]+/, '')
  const imageSrc = cldImage(item.media.url, { w: 1400, h: 1400, crop: 'limit' }) || item.media.url
  const videoSrc = cldVideo(item.media.url) || item.media.url
  const posterSrc = isVideo ? cldVideoPoster(item.media.url) : undefined

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isVideo ? `Video by ${item.real_name}` : `Photo by ${item.real_name}`}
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
          <p className="truncate text-[14px] font-bold not-italic leading-tight text-white">
            {item.real_name}
          </p>
          {username && (
            <Link
              to={`/profile/${encodeURIComponent(username)}`}
              onClick={() => {
                onNavigateProfile?.()
                onClose?.()
              }}
              className="inline-block truncate text-[12px] italic text-white/80 hover:text-white hover:underline"
            >
              ^{username}
            </Link>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close viewer"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/15 text-white transition hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      {/* Media viewport */}
      <div
        className="relative flex flex-1 min-h-0 items-center justify-center p-2 sm:p-6"
        onClick={onClose}
      >
        {isVideo ? (
          <video
            src={videoSrc}
            poster={posterSrc}
            controls
            autoPlay
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full rounded-lg bg-black object-contain shadow-2xl"
          />
        ) : (
          <img
            src={imageSrc}
            alt={item.title || item.media.caption || `Showcase by ${item.real_name}`}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        )}
      </div>

      {/* Bottom caption / open source */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex-1">
          {(item.title || item.body) && (
            <p className="line-clamp-2 text-[13px] text-white/90">
              {item.title || item.body}
            </p>
          )}
          {item.engagement_type && (
            <p className="mt-0.5 text-[11px] font-medium text-white/60">
              {item.engagement_type}
            </p>
          )}
        </div>
        {item.detail_path && (
          <Link
            to={item.detail_path}
            onClick={() => {
              onNavigateProfile?.()
              onClose?.()
            }}
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-bold text-black transition hover:bg-white/90"
          >
            <span>Open post</span>
            <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        )}
      </div>
    </div>
  )
}
