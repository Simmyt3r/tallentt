import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Clapperboard, Plus } from 'lucide-react'
import CompactPageHeader from './CompactPageHeader.jsx'
import { api } from '../lib/api'
import { useAuth } from '../context/AuthContext'
import { UUID_RE, nextLap, shareShowroomPost, showroomPath } from '../lib/showroom'
import { getPrimaryIdentity, identityFromHat, normalizeUsername } from '../lib/profile.js'
import { craftHatPurpose } from '../../shared/hatPurpose.js'
import AddShowroomMedia from './AddShowroomMedia'
import ShowroomDetailModal from './ShowroomDetailModal'
import ShowroomPost from './ShowroomPost'
import ShowroomReportDialog from './ShowroomReportDialog.jsx'
import ShowroomLikersDialog from './ShowroomLikersDialog.jsx'
import ShowroomReels from './ShowroomReels.jsx'
import ShowroomReelsRail from './ShowroomReelsRail.jsx'
import ShowroomQuickPost from './ShowroomQuickPost.jsx'
import { VibeCard } from '../pages/Vibes.jsx'
import { shareSignedWorkPassVideo } from '../lib/workPassVideoShare.js'
import { canOfferShowroomAd, SHOWROOM_AD_POLICY } from '../../shared/showroomAdPolicy.js'

const keyToId = (key) => {
  const idx = key.indexOf('~')
  const raw = idx === -1 ? key : key.slice(0, idx)
  return raw.startsWith('hat:') || raw.startsWith('vibe:') ? raw.slice(raw.indexOf(':') + 1) : raw
}
const VIDEO_AD_SESSION_KEY = 'chombutar-showroom-preview-ad-count-v1'

function sessionAdCount() {
  if (typeof sessionStorage === 'undefined') return 0
  try {
    const n = Number(sessionStorage.getItem(VIDEO_AD_SESSION_KEY) || 0)
    return Number.isInteger(n) ? Math.min(SHOWROOM_AD_POLICY.maximumAdsPerSession, Math.max(0, n)) : 0
  } catch {
    return 0
  }
}

function interleaveFeedKeys(hatIds, vibeIds, view) {
  if (view === 'vibes') return vibeIds.map((id) => `vibe:${id}`)
  if (view === 'talent' || view === 'top12' || view === 'near') return hatIds.map((id) => `hat:${id}`)
  const out = []
  let i = 0
  let j = 0
  while (i < hatIds.length || j < vibeIds.length) {
    if (i < hatIds.length) out.push(`hat:${hatIds[i++]}`)
    if (j < vibeIds.length) out.push(`vibe:${vibeIds[j++]}`)
    if (i < hatIds.length && j < vibeIds.length && out.length % 4 === 2) {
      out.push(`hat:${hatIds[i++]}`)
    }
  }
  return out
}

// Showroom — unified mixed feed blending Talent Hats, Showroom showcases, and
// Hits & Vibes posts into a single lively continuous scroll, with an opt-in
// full-viewport vertical Reels player for talent showcases.
export default function Showroom() {
  const { user } = useAuth()
  const { postId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const modalOpen = Boolean(postId)

  // ── data ──────────────────────────────────────────────────────────────
  const [hatMap, setHatMap] = useState({})
  const [listIds, setListIds] = useState([])
  const [vibeMap, setVibeMap] = useState({})
  const [vibeIds, setVibeIds] = useState([])
  const [vibesCursor, setVibesCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)
  const [search, setSearch] = useState(() => new URLSearchParams(location.search).get('q') || '')
  const [serverSearch, setServerSearch] = useState('')
  const [view, setView] = useState('for_you')
  const [category, setCategory] = useState('')
  const [categories, setCategories] = useState([])
  const [nextCursor, setNextCursor] = useState(null)
  const [galleryCursor, setGalleryCursor] = useState(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [nearbyAvailable, setNearbyAvailable] = useState(true)
  const [postState, setPostState] = useState({ id: null, state: 'idle' })
  const [retryTick, setRetryTick] = useState(0)

  // Opt-in Reels overlay synced with ?mode=reels so Back/refresh work naturally.
  const [reelsOpen, setReelsOpen] = useState(() => new URLSearchParams(location.search).get('mode') === 'reels')
  const [reelsStartId, setReelsStartId] = useState(null)

  // Deep links with ?q=, ?focus=search, or ?mode=reels sync with local UI.
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const query = params.get('q')
    if (query !== null) setSearch((current) => (current === query ? current : query))
    if (params.get('focus') === 'search') document.getElementById('showroom-search')?.focus()
    setReelsOpen(params.get('mode') === 'reels')
  }, [location.search])

  // ── ui ────────────────────────────────────────────────────────────────
  const [muted, setMuted] = useState(false)
  const [showAdd, setShowAdd] = useState(false)
  const [reportHat, setReportHat] = useState(null)
  const [likersHat, setLikersHat] = useState(null)
  const [toast, setToast] = useState('')
  const [pageVisible, setPageVisible] = useState(() => !document.hidden)
  const [activeKey, setActiveKey] = useState(null)
  const [sponsoredVideo, setSponsoredVideo] = useState(null)
  const adVisitsRef = useRef({ seen: new Set(), attempted: new Set(), started: new Set(), shownCount: sessionAdCount(), lastShownAt: 0 })
  const videoAdLookupDisabledRef = useRef(false)

  // ── endless sequence ──────────────────────────────────────────────────
  const [seq, setSeq] = useState([])

  const loadMoreRef = useRef(null)
  const loadMoreHandlerRef = useRef(null)
  const lapCooldownRef = useRef(0)
  const hatMapRef = useRef(hatMap)
  const seqRef = useRef(seq)
  const filteredRef = useRef([])
  const filteredHatIdsRef = useRef([])
  const lastResetRef = useRef(null)
  const ioRef = useRef(null)
  const intersectingRatiosRef = useRef(new Map())
  const feedViewedRef = useRef(new Set())
  const discoverySessionsRef = useRef(new Map())
  const completedDiscoveriesRef = useRef(new Set())
  const discoveryProofRef = useRef(new Set())
  const modalViewedRef = useRef(new Set())
  const likingRef = useRef(new Set())
  const closingRef = useRef(false)
  const toastTimer = useRef(0)
  const fromShowroomRef = useRef(false)

  hatMapRef.current = hatMap
  seqRef.current = seq
  fromShowroomRef.current = Boolean(location.state?.fromShowroom)

  const includeVibes = Boolean(user?.id) && !category && ['for_you', 'trending', 'new', 'vibes'].includes(view)
  const includeShowroom = view !== 'vibes'
  const apiShowroomView = view === 'talent' || view === 'vibes' ? 'for_you' : view

  // ── server-paginated discovery ─────────────────────────────────────────
  useEffect(() => {
    const timer = setTimeout(() => setServerSearch(normalizeUsername(search).trim()), 280)
    return () => clearTimeout(timer)
  }, [search])

  const filters = useMemo(
    () => ({ view: apiShowroomView, category, search: serverSearch }),
    [apiShowroomView, category, serverSearch],
  )
  const filtersKey = [view, category, serverSearch, user?.id ? '1' : '0'].join('|')
  const filtersKeyRef = useRef(filtersKey)
  filtersKeyRef.current = filtersKey

  const applyShowroomList = useCallback((data, append = false) => {
    const commercial = data.hats || []
    const showcases = data.galleryPosts || []
    const hats = []
    let i = 0
    let j = 0
    while (i < commercial.length || j < showcases.length) {
      for (let n = 0; n < 2 && i < commercial.length; n++) hats.push(commercial[i++])
      if (j < showcases.length) hats.push(showcases[j++])
      if (i >= commercial.length && j < showcases.length) hats.push(showcases[j++])
    }
    setHatMap((prev) => {
      const next = { ...prev }
      for (const hat of hats) next[hat.id] = hat
      return next
    })
    setListIds((prev) => {
      if (!append) return hats.map((hat) => hat.id)
      const seen = new Set(prev)
      return [...prev, ...hats.filter((hat) => !seen.has(hat.id)).map((hat) => hat.id)]
    })
    if (!append || data.nextCursor !== undefined) setNextCursor(data.nextCursor || null)
    if (!append || data.galleryNextCursor !== undefined) setGalleryCursor(data.galleryNextCursor || null)
    setNearbyAvailable(data.nearbyAvailable !== false)
    if (data.categories) setCategories(data.categories)
  }, [])

  const applyVibesList = useCallback((data, append = false) => {
    const posts = data.posts || []
    setVibeMap((prev) => {
      const next = { ...prev }
      for (const post of posts) next[post.id] = post
      return next
    })
    setVibeIds((prev) => {
      if (!append) return posts.map((post) => post.id)
      const seen = new Set(prev)
      return [...prev, ...posts.filter((post) => !seen.has(post.id)).map((post) => post.id)]
    })
    if (!append || data.nextCursor !== undefined) setVibesCursor(data.nextCursor || null)
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setLoadError('')
    setListIds([])
    setVibeIds([])
    setSeq([])
    setNextCursor(null)
    setGalleryCursor(null)
    setVibesCursor(null)

    ;(async () => {
      const tasks = []
      const showroomIdx = includeShowroom ? tasks.push(api.getShowroom(filters)) - 1 : -1
      const vibesIdx = includeVibes
        ? tasks.push(api.getVibes(null, null, serverSearch, 'for_you')) - 1
        : -1

      const results = await Promise.allSettled(tasks)
      if (cancelled) return

      let showroomOk = false
      let vibesOk = false
      let firstError = ''

      if (showroomIdx >= 0) {
        const res = results[showroomIdx]
        if (res.status === 'fulfilled') {
          applyShowroomList(res.value)
          showroomOk = true
        } else {
          firstError = res.reason?.message || 'Could not load Showroom.'
        }
      }

      if (vibesIdx >= 0) {
        const res = results[vibesIdx]
        if (res.status === 'fulfilled') {
          applyVibesList(res.value)
          vibesOk = true
        } else if (!firstError) {
          firstError = res.reason?.message || 'Could not load Vibes.'
        }
      }

      if (!showroomOk && !vibesOk && firstError) {
        setLoadError(firstError)
      }
      setLoading(false)
    })()

    return () => {
      cancelled = true
    }
  }, [applyShowroomList, applyVibesList, filters, includeShowroom, includeVibes, serverSearch, reloadTick])

  const refreshFeed = useCallback(async () => {
    try {
      const tasks = []
      if (includeShowroom) tasks.push(api.getShowroom(filters).then((data) => applyShowroomList(data)))
      if (includeVibes) tasks.push(api.getVibes(null, null, serverSearch, 'for_you').then((data) => applyVibesList(data)))
      await Promise.allSettled(tasks)
    } catch (error) {
      console.error(error)
    }
  }, [applyShowroomList, applyVibesList, filters, includeShowroom, includeVibes, serverSearch])

  const loadMore = useCallback(async () => {
    const canMoreShowroom = includeShowroom && Boolean(nextCursor || galleryCursor)
    const canMoreVibes = includeVibes && Boolean(vibesCursor)
    if ((!canMoreShowroom && !canMoreVibes) || loading || loadingMore) return
    setLoadingMore(true)
    const requestedKey = filtersKey
    try {
      const requests = []
      if (canMoreShowroom) {
        const p = nextCursor
          ? api.getShowroom({ ...filters, cursor: nextCursor })
          : api.getGalleryFeed({ ...filters, before: galleryCursor }).then((page) => ({
              galleryPosts: page.posts,
              galleryNextCursor: page.nextCursor,
            }))
        requests.push(p.then((data) => { if (filtersKeyRef.current === requestedKey) applyShowroomList(data, true) }))
      }
      if (canMoreVibes) {
        requests.push(
          api.getVibes(vibesCursor, null, serverSearch, 'for_you').then((data) => {
            if (filtersKeyRef.current === requestedKey) applyVibesList(data, true)
          }),
        )
      }
      await Promise.allSettled(requests)
    } catch (error) {
      if (filtersKeyRef.current === requestedKey) setToast(error.message || 'Could not load more posts.')
    } finally {
      setLoadingMore(false)
    }
  }, [
    applyShowroomList,
    applyVibesList,
    filters,
    filtersKey,
    nextCursor,
    galleryCursor,
    vibesCursor,
    includeShowroom,
    includeVibes,
    serverSearch,
    loading,
    loadingMore,
  ])

  const patchHat = useCallback((id, patch) => {
    setHatMap((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev))
  }, [])

  const patchVibe = useCallback((id, patch) => {
    setVibeMap((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev))
  }, [])

  const removeVibeFromFeed = useCallback((id) => {
    setVibeIds((prev) => prev.filter((item) => item !== id))
    setSeq((prev) => prev.filter((item) => item.id !== `vibe:${id}`))
    setVibeMap((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
  }, [])

  // ── search across both Showroom and Vibes ──────────────────────────────
  const filteredHatIds = useMemo(() => {
    if (!includeShowroom) return []
    const q = normalizeUsername(search).toLowerCase()
    return listIds.filter((id) => {
      const h = hatMap[id]
      if (!h) return false
      if (!q) return true
      return (
        (h.media?.[0]?.caption || '').toLowerCase().includes(q) ||
        (craftHatPurpose(h) || '').toLowerCase().includes(q) ||
        (h.username || '').toLowerCase().includes(q) ||
        (h.owner_full_name || '').toLowerCase().includes(q) ||
        (h.hat_title || '').toLowerCase().includes(q) ||
        (h.hat_name || '').toLowerCase().includes(q) ||
        (h.engagement_niche || '').toLowerCase().includes(q) ||
        (h.category || '').toLowerCase().includes(q) ||
        (h.skills || []).some((s) => s.toLowerCase().includes(q))
      )
    })
  }, [listIds, hatMap, search, includeShowroom])

  const filteredVibeIds = useMemo(() => {
    if (!includeVibes) return []
    const q = normalizeUsername(search).toLowerCase()
    return vibeIds.filter((id) => {
      const p = vibeMap[id]
      if (!p) return false
      if (!q) return true
      return (
        (p.body || '').toLowerCase().includes(q) ||
        (p.username || '').toLowerCase().includes(q) ||
        (p.full_name || '').toLowerCase().includes(q)
      )
    })
  }, [vibeIds, vibeMap, search, includeVibes])

  const filteredKeys = useMemo(
    () => interleaveFeedKeys(filteredHatIds, filteredVibeIds, view),
    [filteredHatIds, filteredVibeIds, view],
  )

  const reelItems = useMemo(
    () => filteredHatIds.map((id) => hatMap[id]).filter(Boolean),
    [filteredHatIds, hatMap],
  )

  const idsSig = filteredKeys.join('|')
  filteredRef.current = filteredKeys
  filteredHatIdsRef.current = filteredHatIds
  const resetKey = [view, category, serverSearch].join('|')

  useEffect(() => {
    if (loading) return
    const ids = filteredRef.current
    const prev = seqRef.current
    if (lastResetRef.current !== resetKey || prev.length === 0) {
      if (!(ids.length === 0 && prev.length === 0)) {
        setSeq(ids.map((id) => ({ key: `${id}~0`, id })))
        intersectingRatiosRef.current.clear()
        setActiveKey(null)
      }
      if (lastResetRef.current !== null && lastResetRef.current !== resetKey) {
        window.scrollTo({ top: 0, behavior: 'instant' })
      }
    } else {
      const allowed = new Set(ids)
      const next = prev.filter((it) => allowed.has(it.id))
      const existing = new Set(next.map((item) => item.id))
      for (const id of ids) {
        if (!existing.has(id)) next.push({ key: `${id}~0`, id })
      }
      if (next.length !== prev.length) setSeq(next)
    }
    lastResetRef.current = resetKey
  }, [loading, resetKey, idsSig])

  const hasMoreApi = Boolean(
    (includeShowroom && (nextCursor || galleryCursor)) || (includeVibes && vibesCursor),
  )

  const appendNextLap = useCallback(() => {
    const now = Date.now()
    if (now - lapCooldownRef.current < 160) return
    if (loading || loadingMore || hasMoreApi || filteredRef.current.length < 2) return
    lapCooldownRef.current = now
    setSeq((previous) => {
      if (!previous.length) return previous
      const ids = filteredRef.current
      const prior = previous.slice(-ids.length).map((item) => item.id)
      return [
        ...previous,
        ...nextLap(ids, previous[previous.length - 1].id, prior).map((id, index) => ({
          id,
          key: `${id}~${previous.length + index}`,
        })),
      ]
    })
  }, [loading, loadingMore, hasMoreApi])

  loadMoreHandlerRef.current = () => {
    if (hasMoreApi) loadMore()
    else appendNextLap()
  }

  // Continuous infinite scroll on window: loads next API page or next shuffled
  // lap smoothly as the subscriber approaches the end of the loaded list.
  useEffect(() => {
    if (loading || loadingMore || seq.length === 0) return undefined
    const node = loadMoreRef.current
    if (!node) return undefined
    const canContinue = Boolean(hasMoreApi || filteredRef.current.length >= 2)
    if (!canContinue) return undefined

    const checkNearBottom = () => {
      const rect = node.getBoundingClientRect()
      if (rect.top <= window.innerHeight + 500) {
        if (hasMoreApi || window.scrollY > 20 || seqRef.current.length < 4) {
          loadMoreHandlerRef.current?.()
        }
      }
    }

    let observer
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) checkNearBottom()
        },
        { rootMargin: '500px 0px' },
      )
      observer.observe(node)
    }
    window.addEventListener('scroll', checkNearBottom, { passive: true })
    document.body.addEventListener('scroll', checkNearBottom, { passive: true })
    const raf = requestAnimationFrame(checkNearBottom)
    return () => {
      cancelAnimationFrame(raf)
      observer?.disconnect()
      window.removeEventListener('scroll', checkNearBottom)
      document.body.removeEventListener('scroll', checkNearBottom)
    }
  }, [loading, loadingMore, hasMoreApi, seq.length, idsSig])

  // ── which post is "active" (pauses scrolled-away video playback) ───────
  const observePost = useCallback((el) => {
    if (typeof IntersectionObserver === 'undefined') return undefined
    let io = ioRef.current
    if (!io) {
      io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const key = entry.target.dataset.postKey
            if (!key) continue
            if (entry.isIntersecting && entry.intersectionRatio >= 0.25) {
              intersectingRatiosRef.current.set(key, entry.intersectionRatio)
            } else {
              intersectingRatiosRef.current.delete(key)
            }
          }
          let bestKey = null
          let bestRatio = 0
          for (const [k, ratio] of intersectingRatiosRef.current.entries()) {
            if (ratio >= bestRatio) {
              bestRatio = ratio
              bestKey = k
            }
          }
          setActiveKey(bestKey)
        },
        { root: null, threshold: [0, 0.25, 0.5, 0.75, 1] },
      )
      ioRef.current = io
    }
    io.observe(el)
    const key = el.dataset.postKey
    return () => {
      io.unobserve(el)
      intersectingRatiosRef.current.delete(key)
    }
  }, [])

  useEffect(
    () => () => {
      ioRef.current?.disconnect()
      ioRef.current = null
    },
    [],
  )

  useEffect(() => {
    const onVis = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  // Release E: Showroom-only, nonbillable sponsor previews.
  useEffect(() => {
    if (!activeKey || modalOpen || reelsOpen || !pageVisible || view === 'top12') setSponsoredVideo(null)
    else setSponsoredVideo((current) => (current && current.postKey !== activeKey ? null : current))
  }, [activeKey, modalOpen, reelsOpen, pageVisible, view])

  useEffect(() => {
    if (!activeKey || modalOpen || reelsOpen || !pageVisible || sponsoredVideo) return undefined
    const id = keyToId(activeKey)
    const hat = hatMapRef.current[id]
    if (!hat) return undefined
    const session = adVisitsRef.current
    session.seen.add(id)
    if (
      !canOfferShowroomAd({
        enabled: !videoAdLookupDisabledRef.current,
        view: apiShowroomView,
        hasSearch: !!serverSearch,
        postCount: session.seen.size,
        shownCount: session.shownCount,
        lastShownAt: session.lastShownAt,
        hasActiveAd: Boolean(sponsoredVideo),
        hasDialog: modalOpen || reelsOpen,
        isVisible: pageVisible,
        eligibleHat: hat.role === 'talent' && !hat.is_entertainment && hat.active !== false,
        alreadyAttempted: session.attempted.has(id),
      })
    ) {
      return undefined
    }
    session.attempted.add(id)
    let cancelled = false
    api
      .getShowroomVideoAd(id)
      .then((data) => {
        if (cancelled) return
        if (!data?.enabled) {
          videoAdLookupDisabledRef.current = true
          return
        }
        const candidate = data.placements?.[id]
        if (candidate?.hat_id === id && candidate.video_url && Date.parse(candidate.ends_at) > Date.now()) {
          setSponsoredVideo({ postKey: activeKey, ad: candidate })
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [activeKey, modalOpen, reelsOpen, pageVisible, sponsoredVideo, apiShowroomView, serverSearch])

  const onSponsorVideoStarted = useCallback((id) => {
    const tracker = adVisitsRef.current
    if (tracker.started.has(id)) return
    tracker.started.add(id)
    tracker.shownCount = Math.min(SHOWROOM_AD_POLICY.maximumAdsPerSession, tracker.shownCount + 1)
    tracker.lastShownAt = tracker.seen.size
    try {
      sessionStorage.setItem(VIDEO_AD_SESSION_KEY, String(tracker.shownCount))
    } catch {
      /* browser storage unavailable */
    }
  }, [])
  const onSponsorVideoDismiss = useCallback(() => setSponsoredVideo(null), [])

  // One view per hat per visit for the feed (video posts, as before).
  useEffect(() => {
    if (!activeKey || modalOpen || reelsOpen) return
    const id = keyToId(activeKey)
    const hat = hatMapRef.current[id]
    if (!hat || hat.media?.[0]?.type !== 'video' || feedViewedRef.current.has(id)) return
    feedViewedRef.current.add(id)
    if (hat.is_entertainment) api.galleryAction('view_gallery', id).catch(() => {})
    else api.recordView(id).catch(() => {})
  }, [activeKey, modalOpen, reelsOpen, patchHat])

  // ── engagement ────────────────────────────────────────────────────────
  const completeDiscovery = useCallback(async (id) => {
    if (completedDiscoveriesRef.current.has(id) || document.hidden) return
    const promise = discoverySessionsRef.current.get(id)
    if (!promise) return
    const session = await promise
    if (!session?.session_id) return
    try {
      const result = await api.discoveryAction('discovery_complete', { session_id: session.session_id })
      if (['awarded', 'held', 'rejected'].includes(result.status)) completedDiscoveriesRef.current.add(id)
    } catch (error) {
      if (error?.status !== 409 && error?.status !== 410) console.warn('Discovery proof not completed', error)
    }
  }, [])

  const recordDiscoveryProof = useCallback(
    async (id, kind, extra = {}) => {
      if (document.hidden || completedDiscoveriesRef.current.has(id)) return
      const session = await discoverySessionsRef.current.get(id)
      if (!session?.session_id) return
      try {
        await api.discoveryAction('discovery_evidence', {
          session_id: session.session_id,
          kind,
          ...extra,
        })
        discoveryProofRef.current.add(id)
        void completeDiscovery(id)
      } catch (error) {
        if (error?.status !== 409 && error?.status !== 410 && error?.status !== 503) {
          console.warn('Discovery evidence could not be recorded', error)
        }
      }
    },
    [completeDiscovery],
  )

  const handleSave = useCallback(
    async (id, saved) => {
      const result = await api.saveHat(id, saved)
      if (result.saved) {
        discoveryProofRef.current.add(id)
        void completeDiscovery(id)
      }
      return result
    },
    [completeDiscovery],
  )

  const handleSecondMedia = useCallback(
    (id, mediaId) => {
      void recordDiscoveryProof(id, 'second_media', { media_id: mediaId })
    },
    [recordDiscoveryProof],
  )

  const toggleLike = useCallback(
    async (id) => {
      const hat = hatMapRef.current[id]
      if (!hat || likingRef.current.has(id)) return
      likingRef.current.add(id)
      const next = !hat.liked_by_me
      const prevLikes = hat.likes || 0
      patchHat(id, { liked_by_me: next, likes: Math.max(0, prevLikes + (next ? 1 : -1)) })
      try {
        if (hat.is_entertainment) await api.galleryAction('like_gallery', id)
        else await api.toggleLike(id)
        if (next && !hat.is_entertainment) void completeDiscovery(id)
      } catch {
        patchHat(id, { liked_by_me: !next, likes: prevLikes })
      } finally {
        likingRef.current.delete(id)
      }
    },
    [patchHat, completeDiscovery],
  )

  const notify = useCallback((message) => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2400)
  }, [])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const removeOwnPost = useCallback(
    async (id) => {
      const post = hatMapRef.current[id]
      if (!post || post.user_id !== user?.id) return
      if (
        !window.confirm(
          post.is_entertainment
            ? 'Delete this entertainment post?'
            : 'Remove from Showroom? Your Hat and existing deals will remain unchanged.',
        )
      ) {
        return
      }
      try {
        if (post.is_entertainment) await api.galleryAction('delete_gallery', id)
        else await api.removeOwnShowroomPost(id)
        setListIds((previous) => previous.filter((item) => item !== id))
        setSeq((previous) => previous.filter((item) => item.id !== `hat:${id}`))
        setHatMap((previous) => {
          const next = { ...previous }
          delete next[id]
          return next
        })
        notify(post.is_entertainment ? 'Showcase post deleted.' : 'Removed from Showroom. Your Hat is still in My Hats.')
        if (window.location.pathname === showroomPath(id)) navigate('/showroom', { replace: true })
      } catch (error) {
        notify(error?.message || 'Could not remove the Showroom post.')
      }
    },
    [navigate, notify, user?.id],
  )

  const handleShare = useCallback(
    async (hat) => {
      const clip = (hat.media || []).find((item) => item.type === 'video' && item.url)
      if (clip) {
        notify('Preparing a video with its signed Niche Card badge…')
        try {
          const outcome = await shareSignedWorkPassVideo({ url: clip.url, username: hat.username })
          if (outcome === 'downloaded') notify('Branded video saved. Share the downloaded file.')
        } catch (err) {
          notify(err.message || 'Could not export branded video.')
        }
        return
      }
      const result = await shareShowroomPost({ id: hat.id, name: getPrimaryIdentity(identityFromHat(hat)) })
      if (result === 'copied') notify('Link copied')
      else if (result === 'failed') notify("Couldn't copy the link")
      if (['copied', 'shared'].includes(result) && modalOpen && postId === hat.id && !hat.is_entertainment) {
        void recordDiscoveryProof(hat.id, 'share', { confirmed: true })
      }
    },
    [notify, modalOpen, postId, recordDiscoveryProof],
  )

  // ── opt-in Reels mode ─────────────────────────────────────────────────
  const openReels = useCallback(
    (startId = null) => {
      setReelsStartId(startId)
      setReelsOpen(true)
      const params = new URLSearchParams(location.search)
      params.set('mode', 'reels')
      navigate({ pathname: location.pathname, search: `?${params.toString()}` }, { replace: false })
    },
    [location.pathname, location.search, navigate],
  )

  const closeReels = useCallback(() => {
    setReelsOpen(false)
    setReelsStartId(null)
    const params = new URLSearchParams(location.search)
    if (params.has('mode')) {
      params.delete('mode')
      const nextSearch = params.toString()
      navigate({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : '' }, { replace: true })
    }
  }, [location.pathname, location.search, navigate])

  const openVibeComments = useCallback(
    (vibeId) => {
      navigate('/vibes/' + encodeURIComponent(vibeId) + '/comments', { state: { fromMixedFeed: true } })
    },
    [navigate],
  )

  // ── the detail modal (driven by the URL) ──────────────────────────────
  const openDetail = useCallback(
    (id, keepReels = false) => {
      const target = showroomPath(id)
      if (window.location.pathname === target) return
      closingRef.current = false
      const search = keepReels ? '?mode=reels' : ''
      navigate(`${target}${search}`, { state: { fromShowroom: true } })
    },
    [navigate],
  )

  const openDetailFromReels = useCallback(
    (id) => {
      setReelsStartId(id)
      openDetail(id, true)
    },
    [openDetail],
  )

  const closeDetail = useCallback(() => {
    if (closingRef.current) return
    closingRef.current = true
    if (fromShowroomRef.current) navigate(-1)
    else navigate('/showroom', { replace: true })
  }, [navigate])
  useEffect(() => {
    if (!postId) closingRef.current = false
  }, [postId])

  const selectRelated = useCallback(
    (id) => {
      navigate(showroomPath(id), { replace: true, state: { fromShowroom: fromShowroomRef.current } })
    },
    [navigate],
  )

  useEffect(() => {
    if (!postId || loading) return undefined
    if (hatMapRef.current[postId]) return undefined
    if (!UUID_RE.test(postId)) {
      setPostState({ id: postId, state: 'unavailable' })
      return undefined
    }
    let cancelled = false
    setPostState({ id: postId, state: 'loading' })
    Promise.all([
      api
        .getGalleryPost(postId)
        .then(({ post }) => ({ hat: post, visibility: { hidden: false } }))
        .catch((error) => {
          if (error?.status !== 404 && error?.status !== 503) throw error
          return Promise.all([api.getHat(postId), api.getShowroomVisibility(postId)]).then(([{ hat }, visibility]) => ({
            hat,
            visibility,
          }))
        }),
    ])
      .then(([{ hat, visibility }]) => {
        if (cancelled) return
        if (!hat || visibility.hidden || hat.active === false || (!hat.is_entertainment && hat.role !== 'talent')) {
          setPostState({ id: postId, state: 'unavailable' })
          return
        }
        setHatMap((prev) => ({ ...prev, [hat.id]: hat }))
        setPostState({ id: postId, state: 'ready' })
      })
      .catch((err) => {
        if (!cancelled) setPostState({ id: postId, state: err?.status === 404 ? 'unavailable' : 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [postId, loading, retryTick])

  const activeHat = postId ? hatMap[postId] || null : null
  const activeHatId = activeHat?.id

  useEffect(() => {
    if (
      !modalOpen ||
      !pageVisible ||
      !activeHat ||
      activeHat.is_entertainment ||
      activeHat.role !== 'talent' ||
      !user?.id ||
      activeHat.user_id === user.id
    ) {
      return undefined
    }
    const id = activeHat.id
    if (!discoverySessionsRef.current.has(id)) {
      discoverySessionsRef.current.set(id, api.discoveryAction('discovery_open', { hat_id: id }).catch(() => null))
    }
    let active = true
    const ping = () => {
      if (document.hidden || !active || completedDiscoveriesRef.current.has(id)) return
      discoverySessionsRef.current.get(id)?.then((session) => {
        if (active && session?.session_id && !document.hidden) {
          api.discoveryAction('discovery_heartbeat', { session_id: session.session_id, visible: true }).catch(() => {})
        }
      })
    }
    const ticker = setInterval(ping, 2800)
    const finalCheck = setTimeout(() => {
      if (active && (hatMapRef.current[id]?.liked_by_me || discoveryProofRef.current.has(id))) {
        void completeDiscovery(id)
      }
    }, 11800)
    return () => {
      active = false
      clearInterval(ticker)
      clearTimeout(finalCheck)
    }
  }, [modalOpen, pageVisible, activeHatId, user?.id, completeDiscovery])

  let modalStatus = 'loading'
  if (activeHat) modalStatus = 'ready'
  else if (!loading && postState.id === postId && postState.state !== 'ready') modalStatus = postState.state

  useEffect(() => {
    if (!postId) {
      modalViewedRef.current.clear()
      return
    }
    const hat = hatMapRef.current[postId]
    if (!hat || modalViewedRef.current.has(postId)) return
    modalViewedRef.current.add(postId)
    if (hat.is_entertainment) api.galleryAction('view_gallery', postId).catch(() => {})
    else api.recordView(postId).catch(() => {})
  }, [postId, activeHatId, patchHat])

  const related = useMemo(() => {
    if (!postId) return []
    const ids = filteredHatIdsRef.current
    const i = ids.indexOf(postId)
    const rotated = i === -1 ? ids : [...ids.slice(i + 1), ...ids.slice(0, i)]
    return rotated.filter((id) => id !== postId).map((id) => hatMap[id]).filter(Boolean)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId, idsSig, hatMap])

  const showReelsRail = !serverSearch && view !== 'top12' && view !== 'vibes' && reelItems.length > 0
  const totalLoadedCount = (includeShowroom ? listIds.length : 0) + (includeVibes ? vibeIds.length : 0)

  let body
  if (loading) {
    body = (
      <div className="-mx-4 sm:mx-0 flex min-h-[260px] items-center justify-center rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-black/15 bg-white animate-pulse">
        <p className="text-black/40 text-[13px] font-medium">Loading showroom…</p>
      </div>
    )
  } else if (loadError && totalLoadedCount === 0) {
    body = (
      <div className="-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border-y border-x-0 sm:border border-red-200 bg-red-50 py-14 px-4 text-center space-y-3">
        <p className="text-red-700 text-[13px] font-medium">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            setLoadError('')
            setLoading(true)
            setReloadTick((t) => t + 1)
          }}
          className="tw-btn-ghost h-10 px-5 text-[13px] inline-flex items-center justify-center"
        >
          Try again
        </button>
      </div>
    )
  } else if (totalLoadedCount === 0) {
    body = (
      <div className="-mx-4 sm:mx-0 bg-white px-6 py-16 text-center sm:rounded-2xl border-y border-x-0 sm:border border-black/15">
        <p className="text-black/45 text-[13px] font-medium">
          {view === 'near' && !nearbyAvailable
            ? 'Add your LGA in Profile to discover talents near you.'
            : view === 'vibes'
              ? 'No Vibes posted yet. Start the conversation above.'
              : 'No eligible posts in this view yet.'}
          {user?.id && view !== 'vibes' ? ' Share a Vibe or post a photo/video showcase.' : ''}
        </p>
      </div>
    )
  } else if (filteredKeys.length === 0) {
    body = (
      <div className="-mx-4 sm:mx-0 bg-white px-6 py-16 text-center sm:rounded-2xl border-y border-x-0 sm:border border-black/15">
        <p className="text-black/45 text-[13px] font-medium">No posts or talents match your search.</p>
      </div>
    )
  } else {
    body = (
      <section aria-label="Showroom posts" className="sr-feed-list space-y-1.5 sm:space-y-2.5">
        {seq.map((it, idx) => {
          const isVibe = it.id.startsWith('vibe:')
          const rawId = keyToId(it.id)
          const railAfterFirst = showReelsRail && idx === 0

          if (isVibe) {
            const post = vibeMap[rawId]
            if (!post) return null
            return (
              <Fragment key={it.key}>
                <VibeCard
                  post={post}
                  me={user}
                  onOpenComments={openVibeComments}
                  onChange={patchVibe}
                  onDeleted={removeVibeFromFeed}
                />
                {railAfterFirst && <ShowroomReelsRail items={reelItems} onOpenReel={openReels} />}
              </Fragment>
            )
          }

          const hat = hatMap[rawId]
          if (!hat) return null
          return (
            <Fragment key={it.key}>
              <ShowroomPost
                postKey={it.key}
                hat={hat}
                playing={it.key === activeKey && !modalOpen && !reelsOpen && pageVisible && sponsoredVideo?.postKey !== it.key}
                showSponsoredBanner={view!=='top12'}
                videoAd={
                  it.key === activeKey && !modalOpen && !reelsOpen && pageVisible && view!=='top12' && sponsoredVideo?.postKey === it.key
                    ? sponsoredVideo.ad
                    : null
                }
                onVideoAdDismiss={onSponsorVideoDismiss}
                onVideoAdStarted={onSponsorVideoStarted}
                muted={muted}
                onMutedChange={setMuted}
                onLike={toggleLike}
                onShowLikes={user?.id && hat.user_id === user.id ? setLikersHat : undefined}
                onShare={handleShare}
                onReport={user?.id && hat.user_id !== user.id ? setReportHat : undefined}
                onDelete={user?.id && hat.user_id === user.id ? removeOwnPost : undefined}
                onView={openDetail}
                observe={observePost}
              />
              {railAfterFirst && <ShowroomReelsRail items={reelItems} onOpenReel={openReels} />}
            </Fragment>
          )
        })}
      </section>
    )
  }

  return (
    <main className="sr-showroom-screen mx-auto -mt-5 md:-mt-7 max-w-[660px] space-y-2 pb-16 sm:space-y-2.5">
      <CompactPageHeader
        title="Showroom"
        searchId="showroom-search"
        searchValue={search}
        onSearchChange={setSearch}
        onSearchSubmit={(term) => setServerSearch(normalizeUsername(term).trim())}
        searchLabel="Search Showroom posts and creators"
        searchPlaceholder="Search Showroom…"
        fixed
        innerClassName="mx-auto max-w-[660px]"
      />

      {view === 'top12' && (
        <p role="status" className="px-1 text-xs font-semibold text-amber-800">
          Top 12 is reserved for Gold and Diamond Niche Cards, ranked by verified completed jobs and Orbit activity. No paid placements.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <nav className="ct-filter-tabs min-w-0 flex-1 gap-3 border-b-0 px-0" aria-label="Showroom discovery views">
          {[
            ['for_you', 'For You'],
            ['talent', 'Showcases'],
            ...(user?.id ? [['vibes', 'Vibes']] : []),
            ['top12', '🏆 Top 12 · Gold+'],
            ['trending', 'Trending'],
            ['new', 'New & Rising'],
            ['near', 'Near You'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setView(value)}
              aria-pressed={view === value}
              className="ct-filter-tab min-h-9 whitespace-nowrap shrink-0 text-[11px]"
            >
              {label}
            </button>
          ))}
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            aria-label="Showroom category"
            className="ct-filter-select max-w-[160px] text-[11px]"
          >
            <option value="">All categories</option>
            {categories.map((option) => (
              <option key={option.id} value={option.name}>
                {option.name}
              </option>
            ))}
          </select>
        </nav>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => openReels(null)}
            aria-label="Watch Talent Showcase Reels"
            title="Watch Reels"
            className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-black/20 bg-white px-3.5 text-[12px] font-bold text-black transition hover:bg-black hover:text-white active:scale-95"
          >
            <Clapperboard size={15} aria-hidden="true" />
            <span>Reels</span>
          </button>

          {user?.id && (
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              aria-label="Add to Showroom"
              title="Add to Showroom"
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0A13E6] px-3.5 text-[12px] font-bold text-white border-[1.5px] border-black shadow-sm hover:bg-black transition active:scale-95"
            >
              <Plus size={15} aria-hidden="true" />
              <span>Post</span>
            </button>
          )}
        </div>
      </div>

      {user?.id && view !== 'top12' && (
        <ShowroomQuickPost
          user={user}
          onOpenShowcase={() => setShowAdd(true)}
          onVibePublished={() => refreshFeed()}
          onNotify={notify}
        />
      )}

      {body}

      {!loading && seq.length > 0 && (hasMoreApi || filteredKeys.length >= 2) && (
        <div ref={loadMoreRef} className="py-3 text-center">
          {loadingMore ? (
            <p className="sr-feed-loading" role="status">
              Loading more posts…
            </p>
          ) : (
            <span className="sr-only">Scroll for more Showroom posts</span>
          )}
        </div>
      )}

      {likersHat && <ShowroomLikersDialog key={likersHat.id} post={likersHat} onClose={() => setLikersHat(null)} />}
      <ShowroomReportDialog
        hat={reportHat}
        onClose={() => setReportHat(null)}
        onReported={(message) => {
          setReportHat(null)
          notify(message)
        }}
      />

      {user?.id && (
        <AddShowroomMedia
          open={showAdd}
          onClose={() => setShowAdd(false)}
          onAdded={(result) => {
            if (result?.message) notify(result.message)
            refreshFeed()
          }}
        />
      )}

      <ShowroomReels
        open={reelsOpen && !modalOpen}
        items={reelItems}
        initialPostId={reelsStartId}
        muted={muted}
        onMutedChange={setMuted}
        onClose={closeReels}
        onLike={toggleLike}
        onShare={handleShare}
        onView={openDetailFromReels}
        onReport={user?.id ? (item) => { if (item.user_id !== user.id) setReportHat(item) } : undefined}
        onLoadMore={loadMore}
        hasMore={hasMoreApi}
        loadingMore={loadingMore}
      />

      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed left-1/2 -translate-x-1/2 z-[70] bottom-[calc(76px+env(safe-area-inset-bottom,0px))] md:bottom-8"
      >
        {toast && (
          <div className="max-w-[calc(100vw-2rem)] break-words rounded-2xl bg-black text-center text-white text-[13px] font-semibold px-4 py-2.5 shadow-lg animate-slide-up">
            {toast}
          </div>
        )}
      </div>

      {modalOpen && (
        <ShowroomDetailModal
          hat={activeHat}
          status={modalStatus}
          related={related}
          muted={muted}
          onMutedChange={setMuted}
          onClose={closeDetail}
          onSelect={selectRelated}
          onLike={toggleLike}
          onSave={handleSave}
          onSecondMedia={handleSecondMedia}
          onShowLikes={user?.id && activeHat?.user_id === user.id ? setLikersHat : undefined}
          onShare={handleShare}
          onReport={user?.id && activeHat?.user_id !== user.id ? setReportHat : undefined}
          onDelete={user?.id && activeHat?.user_id === user.id ? removeOwnPost : undefined}
          onRetry={() => setRetryTick((t) => t + 1)}
          onNotify={notify}
        />
      )}
    </main>
  )
}
