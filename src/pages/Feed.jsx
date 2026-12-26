// Path: src/pages/Feed.jsx
import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import { api } from '../lib/api'
import { useNavigate } from 'react-router-dom'
import BentoCard from '../components/BentoCard'
import { bookHat, submitApplication } from '../lib/hatActions'
import { normalizeUsername } from '../lib/profile.js'
import ContextualMatchesRail from '../components/ContextualMatchesRail.jsx'

const PAGE_SIZE = 12

export default function Feed() {
  const navigate = useNavigate()
  const [hats, setHats] = useState([])
  const [search, setSearch] = useState('')
  const [serverSearch, setServerSearch] = useState('')
  const [cursor, setCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [paging, setPaging] = useState(false)
  const [error, setError] = useState('')
  const [pagingError, setPagingError] = useState('')
  const [reloadTick, setReloadTick] = useState(0)

  const loadMoreRef = useRef(null)
  const loadMoreFnRef = useRef(null)
  const activeQueryRef = useRef({ search: '', tick: 0 })

  // Debounce live typing while letting Enter submit immediately.
  useEffect(() => {
    const clean = normalizeUsername(search)
    if (!clean) {
      setServerSearch('')
      return undefined
    }
    const id = setTimeout(() => setServerSearch(clean), 250)
    return () => clearTimeout(id)
  }, [search])

  useEffect(() => {
    let cancelled = false
    activeQueryRef.current = { search: serverSearch, tick: reloadTick }
    setLoading(true)
    setError('')
    setPagingError('')
    setCursor(null)
    ;(async () => {
      try {
        // No role filter: everyone can browse both clients and talents.
        const data = await api.getHats({
          feed: '1',
          limit: PAGE_SIZE,
          search: serverSearch || undefined,
        })
        if (cancelled) return
        setHats(data.hats || [])
        setCursor(data.nextCursor || null)
      } catch (e) {
        if (!cancelled) {
          setHats([])
          setCursor(null)
          setError(e.message || 'Could not load Bentofield.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [serverSearch, reloadTick])

  async function loadMore() {
    if (!cursor || paging || loading) return
    const snapshotSearch = serverSearch
    const snapshotTick = reloadTick
    const snapshotCursor = cursor
    setPaging(true)
    setPagingError('')
    try {
      const data = await api.getHats({
        feed: '1',
        limit: PAGE_SIZE,
        cursor: snapshotCursor,
        search: snapshotSearch || undefined,
      })
      if (activeQueryRef.current.search !== snapshotSearch || activeQueryRef.current.tick !== snapshotTick) return
      const incoming = data.hats || []
      setHats((prev) => {
        const seen = new Set(prev.map((h) => h.id))
        return [...prev, ...incoming.filter((h) => !seen.has(h.id))]
      })
      setCursor(data.nextCursor || null)
    } catch (e) {
      if (activeQueryRef.current.search === snapshotSearch && activeQueryRef.current.tick === snapshotTick) {
        setPagingError(e.message || 'Could not load more cards.')
      }
    } finally {
      setPaging(false)
    }
  }
  loadMoreFnRef.current = loadMore

  useEffect(() => {
    if (loading || error || !cursor || paging) return undefined
    const node = loadMoreRef.current
    if (!node) return undefined
    const checkNearBottom = () => {
      const rect = node.getBoundingClientRect()
      if (rect.top <= window.innerHeight + 450) loadMoreFnRef.current?.()
    }
    let observer
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) loadMoreFnRef.current?.()
        },
        { rootMargin: '450px 0px' },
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
  }, [loading, error, cursor, paging, hats.length, serverSearch])

  // Every Hat is a separate booking target. Group only for proximity:
  // no rotating a user's prices or availability inside a single card.
  const visibleHats = useMemo(() => {
    const groups = new Map()
    for (const h of hats) {
      if (h.feed_visible !== true) continue
      const owner = h.user_id || h.id
      const key = `${owner}:${h.role || 'unknown'}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(h)
    }
    return [...groups.values()].flatMap((group) =>
      group.map((hat) => ({
        hat,
        siblingHats: group.filter((other) => other.id !== hat.id),
      })),
    )
  }, [hats])

  // Patches a single card in the feed list in place — used so a like/view
  // recorded inside the BentoCardDetailModal (see its `onHatChange`) is
  // reflected the moment the modal closes, without refetching the whole
  // feed or reloading the page.
  function handleHatChange(patch) {
    setHats((prev) => prev.map((h) => (h.id === patch.id ? { ...h, ...patch } : h)))
  }

  return (
    <main className="mx-auto -mt-5 md:-mt-7 max-w-[660px] space-y-2 pb-10 sm:space-y-3">
      <CompactPageHeader
        title="Bentofield"
        searchValue={search}
        onSearchChange={setSearch}
        onSearchSubmit={(term) => setServerSearch(normalizeUsername(term))}
        searchLabel="Search BentoField talents and client Hats"
        searchPlaceholder="Search talents and clients…"
        fixed
        innerClassName="mx-auto max-w-[660px]"
      />
      <ContextualMatchesRail surface="bentofield" />

      {loading ? (
        <p role="status" className="py-16 text-center text-[13px] font-medium text-black/45">
          Loading Bentofield…
        </p>
      ) : error ? (
        <div role="alert" className="-mx-4 sm:mx-0 rounded-none sm:rounded-2xl border border-red-200 bg-red-50 p-5 text-center text-[13px] font-medium text-red-700">
          {error}
          <button
            type="button"
            onClick={() => setReloadTick((t) => t + 1)}
            className="ml-3 inline-flex items-center gap-1 font-bold underline"
          >
            <RefreshCw size={14} aria-hidden="true" /> Retry
          </button>
        </div>
      ) : visibleHats.length === 0 ? (
        <div className="-mx-4 sm:mx-0 bg-white px-6 py-16 text-center sm:rounded-[16px] border-y sm:border border-black/15">
          <p className="text-[13px] font-medium text-black/55">
            No hats yet. Create one or check back soon.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5 sm:space-y-3" aria-label="Bentofield cards">
          {visibleHats.map(({ hat, siblingHats }) => (
            <BentoCard
              key={hat.id}
              hat={hat}
              siblingHats={siblingHats}
              showFeedAction
              edgeToEdge
              onBook={(item, proposal) => bookHat(item, navigate, proposal)}
              onApply={(item, proposal) => submitApplication(item, handleHatChange, navigate, proposal)}
              fullWidth
              onHatChange={handleHatChange}
            />
          ))}
        </div>
      )}

      {!loading && !error && cursor && (
        <div ref={loadMoreRef} className="py-3 text-center">
          {paging ? (
            <p role="status" className="text-[12px] font-semibold text-black/50">
              Loading more Bentofield cards…
            </p>
          ) : pagingError ? (
            <p role="alert" className="text-[12px] text-red-700">
              {pagingError}{' '}
              <button type="button" onClick={loadMore} className="font-bold underline">
                Retry
              </button>
            </p>
          ) : (
            <span className="sr-only">Scroll for more Bentofield cards</span>
          )}
        </div>
      )}
    </main>
  )
}
