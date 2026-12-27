import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Play, RefreshCw } from 'lucide-react'
import { api } from '../lib/api.js'
import { cldImage, cldVideoPoster } from '../lib/cloudinary.js'

/**
 * Header rendered inside Showroom when inspecting a single subscriber's Mini Showroom.
 * Distinct from the subscriber's full profile (/profile/:username).
 * Back always returns to the Cascade directory.
 */
export function MiniShowroomHeader({ creator, username, postCount = 0, onBack }) {
  const cleanUser = String(creator?.username || username || '').replace(/^[@^]+/, '')
  const displayName = creator?.full_name || cleanUser || 'Subscriber'
  const avatarSrc = creator?.avatar_url ? cldImage(creator.avatar_url, { w: 160, h: 160, crop: 'fill' }) : null
  const locationText = [creator?.lga, creator?.country].filter(Boolean).join(', ')

  return (
    <section
      aria-label={`${displayName} Mini Showroom header`}
      className="-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border-y border-x-0 sm:border-[1.5px] border-black/15 bg-white px-4 py-3.5"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-black/15 bg-[#F7F3EB] px-3 text-[12px] font-bold text-black transition hover:bg-black hover:text-white"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Cascade
        </button>
        {cleanUser && (
          <Link
            to={`/profile/${encodeURIComponent(cleanUser)}`}
            className="text-[12px] font-semibold text-[#0A13E6] hover:underline"
          >
            Full profile
          </Link>
        )}
      </div>

      <div className="flex items-center gap-3.5">
        <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-full border border-black/15 bg-[#0A13E6] text-[18px] font-black text-white">
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt={displayName}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            displayName.slice(0, 1).toUpperCase()
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-black leading-tight text-black">
            {displayName}
          </h2>
          {cleanUser && (
            <p className="truncate text-[12px] italic text-black/60">^{cleanUser}</p>
          )}
          <p className="mt-0.5 text-[11.5px] font-medium text-black/55">
            {postCount} {postCount === 1 ? 'showcase' : 'showcases'}
            {locationText ? ` · ${locationText}` : ''}
          </p>
        </div>
      </div>

      {creator?.bio && (
        <p className="mt-2.5 line-clamp-2 text-[12.5px] leading-relaxed text-black/70">
          {creator.bio}
        </p>
      )}
    </section>
  )
}

/**
 * Cascade View directory inside Showroom.
 * Lists Showroom subscribers with a View button that opens their Mini Showroom.
 */
export default function ShowroomCascade({ search = '', onOpenCreator }) {
  const [creators, setCreators] = useState([])
  const [nextCursor, setNextCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const loadMoreRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    api
      .getShowroomCascade({ search, limit: 24 })
      .then((data) => {
        if (cancelled) return
        setCreators(data.creators || [])
        setNextCursor(data.nextCursor || null)
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Could not load Showroom directory.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [search, reloadTick])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return
    setLoadingMore(true)
    try {
      const data = await api.getShowroomCascade({ search, cursor: nextCursor, limit: 24 })
      setCreators((prev) => {
        const seen = new Set(prev.map((c) => c.user_id))
        return [...prev, ...(data.creators || []).filter((c) => !seen.has(c.user_id))]
      })
      setNextCursor(data.nextCursor || null)
    } catch (err) {
      setError(err?.message || 'Could not load more creators.')
    } finally {
      setLoadingMore(false)
    }
  }, [nextCursor, loading, loadingMore, search])

  useEffect(() => {
    if (loading || loadingMore || !nextCursor) return undefined
    const node = loadMoreRef.current
    if (!node || typeof IntersectionObserver !== 'function') return undefined
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore()
      },
      { rootMargin: '400px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [loading, loadingMore, nextCursor, creators.length, loadMore])

  if (loading) {
    return (
      <div className="space-y-2.5" aria-label="Loading Cascade directory">
        {Array.from({ length: 5 }).map((_, index) => (
          <div key={index} className="h-24 rounded-2xl border border-black/10 bg-white animate-pulse" />
        ))}
      </div>
    )
  }

  if (error && creators.length === 0) {
    return (
      <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-10 text-center space-y-3">
        <p className="text-[13px] font-medium text-red-700">{error}</p>
        <button
          type="button"
          onClick={() => setReloadTick((t) => t + 1)}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-red-300 bg-white px-4 text-[12px] font-bold text-red-700"
        >
          <RefreshCw size={14} aria-hidden="true" />
          Try again
        </button>
      </div>
    )
  }

  if (creators.length === 0) {
    return (
      <div className="rounded-2xl border border-black/15 bg-white px-6 py-14 text-center">
        <p className="text-[13.5px] font-medium text-black/55">
          No Showroom creators match your search yet.
        </p>
      </div>
    )
  }

  return (
    <section aria-label="Showroom Cascade subscriber directory" className="space-y-2.5">
      {creators.map((creator) => {
        const avatarSrc = creator.avatar_url ? cldImage(creator.avatar_url, { w: 120, h: 120, crop: 'fill' }) : null
        const locationText = [creator.lga, creator.country].filter(Boolean).join(', ')
        return (
          <article
            key={creator.user_id}
            className="-mx-4 sm:mx-0 flex flex-col gap-3 rounded-none sm:rounded-2xl border-y border-x-0 sm:border-[1.5px] border-black/15 bg-white px-4 py-3.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full border border-black/10 bg-[#0A13E6] text-[15px] font-black text-white">
                  {avatarSrc ? (
                    <img
                      src={avatarSrc}
                      alt={creator.full_name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    String(creator.full_name || creator.username || 'C').slice(0, 1).toUpperCase()
                  )}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[14.5px] font-black leading-tight text-black">
                    {creator.full_name}
                  </p>
                  <p className="truncate text-[12px] italic text-black/60">
                    ^{creator.username}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] font-medium text-black/55">
                    {creator.showcase_count} {creator.showcase_count === 1 ? 'showcase' : 'showcases'}
                    {creator.category ? ` · ${creator.category}` : ''}
                    {locationText ? ` · ${locationText}` : ''}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenCreator(creator.username)}
                aria-label={`View ${creator.full_name}'s Mini Showroom`}
                className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-[#0A13E6] px-5 text-[12.5px] font-bold text-white transition hover:bg-black active:scale-95"
              >
                View
              </button>
            </div>

            {Array.isArray(creator.preview_media) && creator.preview_media.length > 0 && (
              <div className="grid grid-cols-3 gap-1.5">
                {creator.preview_media.slice(0, 3).map((item) => {
                  const isVideo = item.type === 'video'
                  const thumb = isVideo
                    ? cldVideoPoster(item.url, { w: 320, h: 240 })
                    : cldImage(item.url, { w: 320, h: 240, crop: 'fill' }) || item.url
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenCreator(creator.username)}
                      className="relative aspect-[4/3] overflow-hidden rounded-lg bg-[#14192A]"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={(e) => { e.currentTarget.style.display = 'none' }}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="h-full w-full bg-[#182042]" />
                      )}
                      {isVideo && (
                        <span
                          aria-hidden="true"
                          className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white"
                        >
                          <Play size={11} fill="currentColor" className="translate-x-[0.5px]" />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </article>
        )
      })}

      {nextCursor && (
        <div ref={loadMoreRef} className="py-3 text-center">
          {loadingMore ? (
            <p role="status" className="text-[12px] font-semibold text-black/50">
              Loading more creators…
            </p>
          ) : (
            <span className="sr-only">Scroll for more Showroom creators</span>
          )}
        </div>
      )}
    </section>
  )
}
