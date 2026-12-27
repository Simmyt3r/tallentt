// Path: src/components/profile/PortfolioViewerModal.jsx
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react'
import { cldImage, cldVideo, cldVideoPoster } from '../../lib/cloudinary'

export default function PortfolioViewerModal({ items, activeIndex, onClose, onNavigate }) {
  const closeButtonRef = useRef(null)
  const [mediaFailed, setMediaFailed] = useState(false)

  useEffect(() => {
    setMediaFailed(false)
  }, [activeIndex, items])

  useEffect(() => {
    const scrollY = window.scrollY
    const previouslyFocused = document.activeElement
    document.documentElement.classList.add('modal-open')
    document.body.classList.add('modal-open')
    document.body.style.top = `-${scrollY}px`
    closeButtonRef.current?.focus()
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
      document.body.style.top = ''
      window.scrollTo(0, scrollY)
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus()
    }
  }, [])

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose?.()
      if (e.key === 'ArrowLeft') onNavigate?.(-1)
      if (e.key === 'ArrowRight') onNavigate?.(1)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, onNavigate])

  if (!items?.length) return null
  const item = items[activeIndex]
  const hasMultiple = items.length > 1
  const videoPoster = item.type === 'video' ? (item.poster_url || cldVideoPoster(item.url, { w: 1080, crop: 'limit' }) || undefined) : undefined

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={item.caption || item.hat_title || 'Portfolio media'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.()
      }}
    >
      <div className="modal-panel relative flex flex-col overflow-hidden !border-black !bg-black">
        <button
          ref={closeButtonRef}
          type="button"
          onClick={onClose}
          aria-label="Close portfolio viewer"
          className="modal-close absolute right-3 top-3 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-black/65 text-white transition hover:bg-black"
        >
          <X size={18} />
        </button>

        {hasMultiple && (
          <>
            <button
              type="button"
              onClick={() => onNavigate?.(-1)}
              aria-label="Previous media"
              className="absolute left-2 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black"
            >
              <ChevronLeft size={20} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.(1)}
              aria-label="Next media"
              className="absolute right-2 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white transition hover:bg-black"
            >
              <ChevronRight size={20} />
            </button>
          </>
        )}

        <div className="flex min-h-[55vh] w-full flex-1 items-center justify-center bg-black p-2">
          {mediaFailed ? (
            <div className="flex flex-col items-center gap-2 text-white/65">
              <ImageOff size={30} aria-hidden="true" />
              <p className="text-[13px] font-semibold">This media couldn&rsquo;t be loaded.</p>
            </div>
          ) : item.type === 'video' ? (
            <video
              key={item.id || item.url}
              src={cldVideo(item.url, { w: 1080 }) || item.url}
              poster={videoPoster}
              controls
              autoPlay
              playsInline
              onError={() => setMediaFailed(true)}
              className="max-h-[78dvh] max-w-full object-contain"
            />
          ) : (
            <img
              key={item.id || item.url}
              src={cldImage(item.url, { w: 1600, crop: 'limit' }) || item.url}
              alt={item.caption || item.hat_title || ''}
              referrerPolicy="no-referrer"
              onError={() => setMediaFailed(true)}
              className="max-h-[78dvh] max-w-full object-contain"
            />
          )}
        </div>

        {(item.caption || item.hat_title || hasMultiple) && (
          <div className="shrink-0 border-t border-white/10 bg-[#0B0D12] px-4 py-3 text-white">
            {(item.caption || item.hat_title) && (
              <p className="text-[13px] font-medium leading-snug text-white/95">{item.caption || item.hat_title}</p>
            )}
            {hasMultiple && (
              <p className="mt-0.5 text-[11px] font-medium text-white/60 tabular-nums">
                {activeIndex + 1} / {items.length}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
