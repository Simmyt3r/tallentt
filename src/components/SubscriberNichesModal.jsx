import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Play, X } from 'lucide-react'
import { api } from '../lib/api.js'
import { cldImage, cldVideoPoster } from '../lib/cloudinary.js'
import { collapseEngagementTypes } from '../../shared/homeSubscriber.js'

/**
 * Displays a subscriber's complete list of registered niches when "+N More"
 * is clicked on a Talent card in the Home Subscriber Discovery Gallery.
 * Unboxed metadata rows with clean hairlines; zero-pill clutter.
 */
export default function SubscriberNichesModal({
  subscriber,
  onClose,
  onNavigateProfile,
}) {
  const username = String(subscriber?.username || '').replace(/^[@^]+/, '')
  const displayName = subscriber?.display_name || subscriber?.full_name || username
  const profilePath = subscriber?.profile_path || (username ? `/profile/${encodeURIComponent(username)}` : '')

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [niches, setNiches] = useState([])
  const [expandedEngagementIds, setExpandedEngagementIds] = useState(() => new Set())

  useEffect(() => {
    if (!username) return undefined
    let active = true
    setLoading(true)
    setError('')
    api
      .getSubscriberNiches(username)
      .then((res) => {
        if (!active) return
        setNiches(Array.isArray(res?.niches) ? res.niches : [])
      })
      .catch((err) => {
        if (!active) return
        setError(err?.message || 'Could not load registered niches.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [username])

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

  const toggleExpand = (id) => {
    setExpandedEngagementIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="subscriber-niches-heading"
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/55 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-[520px] flex-col overflow-hidden rounded-t-2xl bg-[#F7F3EB] text-black shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-black/10 bg-white px-5 py-4">
          <div className="min-w-0">
            <h2 id="subscriber-niches-heading" className="truncate text-[16px] font-black leading-tight text-black">
              {displayName}{' '}
              {username && (
                <span className="text-[13px] font-normal italic text-black/55">^{username}</span>
              )}
            </h2>
            <p className="mt-0.5 text-[12px] text-black/55">
              Registered niches &amp; engagement opportunities
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close niches list"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-black/10 text-black/70 transition hover:bg-black/5 hover:text-black"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {loading ? (
            <div className="space-y-3 py-2" aria-label="Loading niches">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 py-2">
                  <div className="h-14 w-14 shrink-0 animate-pulse rounded-lg bg-black/10" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-2/3 animate-pulse rounded bg-black/10" />
                    <div className="h-3 w-1/3 animate-pulse rounded bg-black/10" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <p role="alert" className="py-6 text-center text-[13px] font-semibold text-red-700">
              {error}
            </p>
          ) : niches.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-black/55">
              No registered niches yet.
            </p>
          ) : (
            <ul className="divide-y divide-black/10">
              {niches.map((niche) => {
                const isVideo = niche.media?.type === 'video'
                const mediaUrl = niche.media?.url || ''
                const thumb = mediaUrl
                  ? isVideo
                    ? niche.media?.poster_url || cldVideoPoster(mediaUrl, { w: 160, h: 160 })
                    : cldImage(mediaUrl, { w: 160, h: 160, crop: 'fill' }) || mediaUrl
                  : ''
                const collapsed = collapseEngagementTypes(niche.engagement_types || [])
                const expanded = expandedEngagementIds.has(niche.id)

                return (
                  <li key={niche.id} className="flex items-start gap-3.5 py-3.5">
                    <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-black/10 bg-[#14192A]">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={niche.display_title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="grid h-full w-full place-items-center bg-[#0A13E6]/10 text-[15px] font-black text-[#0A13E6]">
                          {(niche.niche_title || 'T').slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      {isVideo && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/60 text-white"
                        >
                          <Play size={9} fill="currentColor" className="translate-x-[0.5px]" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-bold leading-snug text-black">
                        {niche.display_title}
                      </p>
                      {niche.is_trending && (
                        <p className="mt-0.5 text-[11px] font-semibold text-[#0A13E6]">
                          Currently trending
                        </p>
                      )}
                      {collapsed.primary && (
                        <div className="mt-1 text-[12px] text-black/60">
                          <span>{collapsed.primary}</span>
                          {collapsed.additionalCount > 0 && !expanded && (
                            <>
                              <span className="mx-1.5 text-black/30">·</span>
                              <button
                                type="button"
                                onClick={() => toggleExpand(niche.id)}
                                className="font-semibold text-[#0A13E6] hover:underline"
                              >
                                +{collapsed.additionalCount} More
                              </button>
                            </>
                          )}
                          {collapsed.additionalCount > 0 && expanded && (
                            <p className="mt-0.5 text-[12px] text-black/55">
                              {collapsed.additional.join(' · ')}{' '}
                              <button
                                type="button"
                                onClick={() => toggleExpand(niche.id)}
                                className="ml-1 font-semibold text-[#0A13E6] hover:underline"
                              >
                                Show less
                              </button>
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div
          className="flex shrink-0 items-center justify-between gap-3 border-t border-black/10 bg-white px-5 py-3.5"
          style={{ paddingBottom: 'max(0.875rem, env(safe-area-inset-bottom))' }}
        >
          <span className="text-[12px] text-black/50">
            One account, one unified profile
          </span>
          {profilePath && (
            <Link
              to={profilePath}
              onClick={() => {
                onNavigateProfile?.()
                onClose?.()
              }}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white transition hover:opacity-95"
            >
              <span>View full profile</span>
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
    </div>
  )
}
