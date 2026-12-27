// Path: src/components/profile/PortfolioSection.jsx
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ImageIcon, ImageOff, Play } from 'lucide-react'
import { cldImage, cldVideoPoster } from '../../lib/cloudinary'
import PortfolioViewerModal from './PortfolioViewerModal.jsx'

function PortfolioTile({ item, index, onOpen }) {
  const [failed, setFailed] = useState(false)
  const isVideo = item.type === 'video'
  const poster = isVideo ? (item.poster_url || cldVideoPoster(item.url, { w: 400, h: 400 })) : ''
  const imageSrc = !isVideo ? cldImage(item.url, { w: 400, h: 400 }) || item.url : ''

  return (
    <button
      type="button"
      onClick={() => onOpen(index)}
      aria-label={item.caption || item.hat_title || `Portfolio media ${index + 1}`}
      className="group relative aspect-square overflow-hidden rounded-[14px] border-[1.5px] border-black/10 bg-[#14192A]"
    >
      {failed ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-[#EFEBE3] text-[11px] font-medium text-black/45">
          <ImageOff size={18} aria-hidden="true" />
          <span>Unavailable</span>
        </div>
      ) : isVideo ? (
        <>
          {poster ? (
            <img
              src={poster}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <video
              src={`${item.url}#t=0.1`}
              muted
              playsInline
              preload="metadata"
              onError={() => setFailed(true)}
              className="h-full w-full object-cover"
            />
          )}
          <span className="absolute inset-0 flex items-center justify-center bg-black/25 transition group-hover:bg-black/35">
            <Play size={22} className="fill-white text-white" />
          </span>
        </>
      ) : (
        <img
          src={imageSrc}
          alt={item.caption || ''}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover transition group-hover:scale-[1.03]"
        />
      )}
    </button>
  )
}

export default function PortfolioSection({ items, isOwner, title = 'Portfolio', emptyMessage, addLink = '/create', addLabel = 'Add Portfolio' }) {
  const [activeIndex, setActiveIndex] = useState(null)

  if (!items?.length && !isOwner) return null

  return (
    <section aria-labelledby="portfolio-heading" className="space-y-3">
      <h2 id="portfolio-heading" className="text-[15px] font-bold tracking-tight">
        {title}
      </h2>

      {items?.length ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {items.map((item, i) => (
            <PortfolioTile key={item.id || `${item.url}-${i}`} item={item} index={i} onOpen={setActiveIndex} />
          ))}
        </div>
      ) : (
        <div className="space-y-2.5 rounded-[20px] border-[1.5px] border-dashed border-black/15 bg-[#F5F3EF] px-5 py-10 text-center">
          <ImageIcon size={22} className="mx-auto text-black/30" />
          <p className="text-[13px] font-semibold">Show your work</p>
          <p className="mx-auto max-w-[320px] text-[12px] text-black/50">
            {emptyMessage || 'Add portfolio media to help clients understand what you can do.'}
          </p>
          <Link to={addLink} className="tw-btn-primary mt-1 inline-flex h-9 px-4 text-[12px]">
            {addLabel}
          </Link>
        </div>
      )}

      {isOwner && title === 'Portfolio' && items?.length > 0 && (
        <p className="text-[11px] font-medium text-black/40">
          Portfolio media comes from your active Talent hats. Manage it from{' '}
          <Link to="/my-hats" className="underline underline-offset-2 hover:text-black">
            My Hats
          </Link>
          .
        </p>
      )}

      {activeIndex != null && (
        <PortfolioViewerModal
          items={items}
          activeIndex={activeIndex}
          onClose={() => setActiveIndex(null)}
          onNavigate={(delta) =>
            setActiveIndex((i) => (i + delta + items.length) % items.length)
          }
        />
      )}
    </section>
  )
}