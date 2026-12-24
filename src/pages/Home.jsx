import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Play, RefreshCw, X, Layers } from 'lucide-react'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import HomeMediaViewer from '../components/HomeMediaViewer.jsx'
import HomeVideoCover from '../components/HomeVideoCover.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { api } from '../lib/api.js'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary.js'
import { ENGAGEMENT_TYPES } from '../../shared/engagementTypes.js'
import { HOME_VIDEO_PREVIEW_SECONDS } from '../../shared/homePost.js'

// Preserve loaded Home gallery, active engagement filter and scroll position
// when returning from picture/video viewing or a subscriber profile.
let homeSnapshot = null

function HomeCard({ item, onOpenMedia, onBeforeNavigate, videoActive = true }) {
  const navigate = useNavigate()
  const [imgFailed, setImgFailed] = useState(false)
  const username = String(item.username || '').replace(/^[@^]+/, '')
  const isHomePost = item.kind === 'home_post'
  const coverMedia = (isHomePost ? item.niche_cover : item.media) || item.media
  const hasMedia = Boolean(coverMedia?.url)
  const isVideo = hasMedia && coverMedia.type === 'video'
  const postMediaCount = isHomePost && Array.isArray(item.post_media) ? item.post_media.length : 0

  const mediaUrl = hasMedia ? coverMedia.url : ''
  const thumbSrc = hasMedia
    ? isVideo
      ? cldVideoPoster(mediaUrl, { w: 560, h: 560 })
      : cldImage(mediaUrl, { w: 560, h: 560, crop: 'fill' }) || mediaUrl
    : ''
  const previewVideoSrc = isVideo ? cldVideo(mediaUrl) || mediaUrl : ''

  const handleCardSurfaceClick = () => {
    if (isHomePost || (hasMedia && !imgFailed)) {
      onOpenMedia(item)
      return
    }
    onBeforeNavigate()
    navigate(item.detail_path || (username ? `/profile/${encodeURIComponent(username)}` : '/home'))
  }

  return (
    <article className="group relative aspect-square overflow-hidden rounded-xl border border-black/10 bg-[#14192A]">
      <button
        type="button"
        onClick={handleCardSurfaceClick}
        aria-label={
          isHomePost
            ? `Open ${item.display_niche_title || 'post'} by ${item.real_name}`
            : isVideo
              ? `Play video from ${item.real_name}`
              : hasMedia
                ? `View photo from ${item.real_name}`
                : `Open post from ${item.real_name}`
        }
        className="block h-full w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#0A13E6]"
      >
        {hasMedia && !imgFailed ? (
          <>
            {isVideo ? (
              <HomeVideoCover
                src={previewVideoSrc}
                poster={thumbSrc || undefined}
                alt={item.display_niche_title || item.title || item.real_name}
                previewSeconds={HOME_VIDEO_PREVIEW_SECONDS}
                active={videoActive}
                className="h-full w-full object-cover"
              />
            ) : thumbSrc ? (
              <img
                src={thumbSrc}
                alt={item.display_niche_title || item.title || item.real_name}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-[#182042] p-3 text-center text-[12px] font-semibold text-white/85">
                <span className="line-clamp-4">{item.display_niche_title || item.title || item.real_name}</span>
              </div>
            )}

            {isVideo && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm"
              >
                <Play size={14} fill="currentColor" className="translate-x-[1px]" />
              </span>
            )}
            {isHomePost && postMediaCount > 1 && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm"
              >
                <Layers size={11} />
                {postMediaCount}
              </span>
            )}
          </>
        ) : (
          <div className="flex h-full w-full flex-col justify-center bg-gradient-to-br from-[#0A13E6] via-[#131C72] to-[#0B0F24] p-3.5 pb-16 text-white">
            <p className="line-clamp-4 text-[13px] font-semibold leading-snug text-white/95">
              {item.display_niche_title || item.body || item.title || item.real_name}
            </p>
          </div>
        )}
      </button>

      {/* Subscriber & niche identity overlay: optional "Talented <Niche>", Real name (bold), clickable italic Username */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent px-2.5 pb-2.5 pt-9">
        {isHomePost && item.display_niche_title && (
          <p className="truncate text-[11px] font-bold leading-tight text-[#B5BDFF] drop-shadow-sm">
            {item.display_niche_title}
          </p>
        )}
        <p className="truncate text-[13px] font-bold not-italic leading-tight text-white drop-shadow-sm">
          {item.real_name}
        </p>
        {username && (
          <Link
            to={`/profile/${encodeURIComponent(username)}`}
            onClick={(event) => {
              event.stopPropagation()
              onBeforeNavigate()
            }}
            className="pointer-events-auto mt-0.5 inline-flex max-w-full items-center truncate text-[11px] italic leading-tight text-white/90 hover:text-white hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
          >
            ^{username}
          </Link>
        )}
      </div>
    </article>
  )
}

export default function Home() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [restored] = useState(() => {
    const saved = homeSnapshot
    const sameUser = (saved?.userId || null) === (user?.id || null)
    return sameUser && saved ? saved : null
  })

  const [engagement, setEngagement] = useState(() => restored?.engagement || 'All')
  const [search, setSearch] = useState(() => restored?.search || '')
  const [serverSearch, setServerSearch] = useState(() => restored?.serverSearch || '')
  const [items, setItems] = useState(() => restored?.items || [])
  const [nextCursor, setNextCursor] = useState(() => restored?.nextCursor || null)
  const [loading, setLoading] = useState(() => !restored)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [viewerItem, setViewerItem] = useState(null)
  const [reloadTick, setReloadTick] = useState(0)

  const loadMoreRef = useRef(null)
  const mountedRef = useRef(true)
  const requestIdRef = useRef(0)
  const skipInitialFetchRef = useRef(Boolean(restored))
  const snapshotStateRef = useRef({})
  snapshotStateRef.current = {
    userId: user?.id || null,
    items,
    nextCursor,
    engagement,
    search,
    serverSearch,
  }

  const saveSnapshot = useCallback(() => {
    homeSnapshot = {
      ...snapshotStateRef.current,
      scrollY: window.scrollY,
    }
  }, [])

  // Restore scroll position seamlessly when returning from a profile or viewer.
  useLayoutEffect(() => {
    if (!restored) return undefined
    const raf = requestAnimationFrame(() => {
      window.scrollTo({ top: restored.scrollY || 0, behavior: 'instant' })
    })
    return () => cancelAnimationFrame(raf)
  }, [restored])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      saveSnapshot()
    }
  }, [saveSnapshot])

  useEffect(() => {
    const timer = setTimeout(() => setServerSearch(search.trim()), 280)
    return () => clearTimeout(timer)
  }, [search])

  // Prepend newly published Home posts immediately when created via Home's Create modal.
  useEffect(() => {
    const onHomePostCreated = (event) => {
      const created = event?.detail
      if (!created?.id) return
      const matchesFilter = engagement === 'All' || engagement === 'Exhibition / Showcase'
      if (matchesFilter && !serverSearch) {
        setItems((prev) => {
          const filtered = prev.filter((item) => item.id !== created.id)
          const next = [created, ...filtered]
          homeSnapshot = {
            ...snapshotStateRef.current,
            items: next,
            scrollY: 0,
          }
          return next
        })
        window.scrollTo({ top: 0, behavior: 'instant' })
      } else {
        setEngagement('All')
        setSearch('')
        setServerSearch('')
        setReloadTick((t) => t + 1)
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
    }
    window.addEventListener('chombutar:home-post-created', onHomePostCreated)
    return () => window.removeEventListener('chombutar:home-post-created', onHomePostCreated)
  }, [engagement, serverSearch])

  // Deep-link support for /home?post=<uuid>
  const linkedPostId = searchParams.get('post')
  useEffect(() => {
    if (!linkedPostId) return undefined
    const existing = items.find((item) => item.raw_id === linkedPostId || item.id === `home:${linkedPostId}`)
    if (existing) {
      setViewerItem(existing)
      return undefined
    }
    let cancelled = false
    api.getHomePost(linkedPostId)
      .then((res) => {
        if (!cancelled && res?.post) setViewerItem(res.post)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [linkedPostId, items])

  const closeViewer = useCallback(() => {
    setViewerItem(null)
    if (searchParams.has('post')) {
      const next = new URLSearchParams(searchParams)
      next.delete('post')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  const handleDeleteHomePost = useCallback(async (post) => {
    const rawId = post.raw_id || String(post.id || '').replace(/^home:/, '')
    await api.deleteHomePost(rawId)
    setItems((prev) => {
      const next = prev.filter((item) => item.id !== post.id)
      homeSnapshot = { ...snapshotStateRef.current, items: next }
      return next
    })
  }, [])

  // Fetch initial page whenever engagement filter or search changes (race-safe via requestIdRef).
  useEffect(() => {
    if (skipInitialFetchRef.current) {
      skipInitialFetchRef.current = false
      return undefined
    }
    const reqId = ++requestIdRef.current
    setLoading(true)
    setLoadingMore(false)
    setError('')
    api
      .getHomeFeed({ engagement, search: serverSearch, limit: 24 })
      .then((data) => {
        if (reqId !== requestIdRef.current || !mountedRef.current) return
        const nextItems = data.items || []
        const seen = new Set()
        const deduped = nextItems.filter((it) => {
          if (!it?.id || seen.has(it.id)) return false
          seen.add(it.id)
          return true
        })
        setItems(deduped)
        setNextCursor(data.nextCursor || null)
        homeSnapshot = {
          userId: user?.id || null,
          items: deduped,
          nextCursor: data.nextCursor || null,
          engagement,
          search,
          serverSearch,
          scrollY: 0,
        }
      })
      .catch((err) => {
        if (reqId === requestIdRef.current && mountedRef.current) {
          setError(err?.message || 'Could not load Home discovery.')
        }
      })
      .finally(() => {
        if (reqId === requestIdRef.current && mountedRef.current) setLoading(false)
      })
    return undefined
  }, [engagement, serverSearch, reloadTick, user?.id])

  const loadMore = useCallback(async () => {
    if (!nextCursor || loading || loadingMore) return
    const reqId = requestIdRef.current
    const activeEngagement = engagement
    const activeSearch = serverSearch
    setLoadingMore(true)
    try {
      const data = await api.getHomeFeed({
        engagement: activeEngagement,
        search: activeSearch,
        cursor: nextCursor,
        limit: 24,
      })
      // Drop late pagination responses if filter/search changed while in flight.
      if (!mountedRef.current || reqId !== requestIdRef.current) return
      setItems((prev) => {
        const seen = new Set(prev.map((it) => it.id))
        const appended = (data.items || []).filter((it) => it?.id && !seen.has(it.id))
        return appended.length ? [...prev, ...appended] : prev
      })
      setNextCursor(data.nextCursor || null)
    } catch (err) {
      if (mountedRef.current && reqId === requestIdRef.current) {
        setError(err?.message || 'Could not load more posts.')
      }
    } finally {
      if (mountedRef.current && reqId === requestIdRef.current) setLoadingMore(false)
    }
  }, [nextCursor, loading, loadingMore, engagement, serverSearch])

  // Continuous infinite scrolling on window.
  useEffect(() => {
    if (loading || loadingMore || !nextCursor) return undefined
    const node = loadMoreRef.current
    if (!node) return undefined

    const checkNearBottom = () => {
      const rect = node.getBoundingClientRect()
      if (rect.top <= window.innerHeight + 650) {
        loadMore()
      }
    }

    let observer
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) checkNearBottom()
        },
        { rootMargin: '650px 0px' },
      )
      observer.observe(node)
    }
    window.addEventListener('scroll', checkNearBottom, { passive: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener('scroll', checkNearBottom)
    }
  }, [loading, loadingMore, nextCursor, items.length, loadMore])

  const selectEngagement = (next) => {
    if (next === engagement) return
    setEngagement(next)
    setNextCursor(null)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const isMember = Boolean(user?.id)

  return (
    <main className={`mx-auto max-w-[1440px] space-y-3 pb-14 ${isMember ? '-mt-5 md:-mt-7' : '-mt-2'}`}>
      <CompactPageHeader
        title="Home"
        searchId="home-search"
        searchValue={search}
        onSearchChange={setSearch}
        onSearchSubmit={(term) => setServerSearch(String(term || '').trim())}
        searchLabel="Search Home subscribers and content"
        searchPlaceholder="Search talents or content…"
        fixed={isMember}
        className={isMember ? '' : '!top-0'}
        innerClassName="mx-auto max-w-[1440px]"
      />

      {/* Horizontal Explore Engagements filter bar — 11 established types + All default */}
      <section
        aria-label="Explore Engagements filter"
        className={`sticky z-10 -mx-4 border-b border-black/10 bg-[#F7F3EB]/95 px-4 py-2 backdrop-blur-md md:mx-0 md:px-0 ${
          isMember ? 'top-[116px] md:top-[124px]' : 'top-[56px] md:top-[64px]'
        }`}
      >
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => selectEngagement('All')}
            aria-pressed={engagement === 'All'}
            className={`min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[12px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6] ${
              engagement === 'All'
                ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                : 'border-black/15 bg-white text-black/75 hover:border-black/40 hover:text-black'
            }`}
          >
            All
          </button>

          {ENGAGEMENT_TYPES.map((type) => {
            const active = engagement === type
            return (
              <button
                key={type}
                type="button"
                onClick={() => selectEngagement(type)}
                aria-pressed={active}
                className={`min-h-9 shrink-0 whitespace-nowrap rounded-full border px-3.5 text-[12px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6] ${
                  active
                    ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                    : 'border-black/15 bg-white text-black/75 hover:border-black/40 hover:text-black'
                }`}
              >
                {type}
              </button>
            )
          })}

          {engagement !== 'All' && (
            <button
              type="button"
              onClick={() => selectEngagement('All')}
              aria-label="Clear engagement filter"
              className="inline-flex min-h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[12px] font-bold text-black/60 hover:bg-black/[0.06] hover:text-black"
            >
              <X size={13} aria-hidden="true" />
              Clear
            </button>
          )}
        </div>
      </section>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="inline-flex min-h-9 items-center gap-1.5 font-bold underline"
          >
            <RefreshCw size={14} aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div
          aria-label="Loading discovery gallery"
          className="grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {Array.from({ length: 10 }).map((_, index) => (
            <div key={index} className="aspect-square rounded-xl border border-black/10 bg-black/[0.06] animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-black/10 bg-white px-6 py-16 text-center space-y-3">
          <p className="text-[14px] font-bold text-black/80">
            {engagement === 'All'
              ? 'No showcases match your search yet.'
              : `No posts found under ${engagement} yet.`}
          </p>
          {engagement !== 'All' && (
            <button
              type="button"
              onClick={() => selectEngagement('All')}
              className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white"
            >
              Show all engagements
            </button>
          )}
        </div>
      ) : (
        <section
          aria-label="Subscriber discovery gallery"
          className="grid grid-cols-2 gap-2.5 sm:gap-3.5 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
        >
          {items.map((item) => (
            <HomeCard
              key={item.id}
              item={item}
              videoActive={!viewerItem}
              onOpenMedia={(selected) => {
                saveSnapshot()
                setViewerItem(selected)
              }}
              onBeforeNavigate={saveSnapshot}
            />
          ))}
        </section>
      )}

      {!loading && nextCursor && (
        <div ref={loadMoreRef} className="py-5 text-center">
          {loadingMore ? (
            <p role="status" className="text-[12px] font-semibold text-black/50">
              Loading more subscribers…
            </p>
          ) : (
            <span className="sr-only">Scroll to load more subscribers</span>
          )}
        </div>
      )}

      {viewerItem && (
        <HomeMediaViewer
          item={viewerItem}
          currentUserId={user?.id || null}
          onDelete={handleDeleteHomePost}
          onClose={closeViewer}
          onNavigateProfile={saveSnapshot}
        />
      )}
    </main>
  )
}
