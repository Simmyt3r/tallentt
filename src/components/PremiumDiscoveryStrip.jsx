import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lock, Play } from 'lucide-react'
import { api } from '../lib/api.js'
import { fmtNgn } from '../../shared/monetization.js'
import PremiumProductViewer from './PremiumProductViewer.jsx'

function lowestPrice(product) {
  const candidates = [
    product.price_video_ngn,
    product.price_sub_monthly_ngn,
    product.price_sub_quarterly_ngn,
    product.price_sub_annual_ngn,
  ].filter((n) => Number(n) > 0)
  for (const season of product.seasons || []) {
    if (Number(season.price_season_ngn) > 0) candidates.push(Number(season.price_season_ngn))
    for (const ep of season.episodes || []) {
      if (Number(ep.price_episode_ngn) > 0) candidates.push(Number(ep.price_episode_ngn))
    }
  }
  return candidates.length ? Math.min(...candidates) : null
}

/**
 * Inline paid-content discovery strip for Showroom and Hits & Vibes.
 * Never mounted on Bentofield. Public view counts are strictly hidden.
 */
export default function PremiumDiscoveryStrip({ surface = 'showroom', search = '' }) {
  const [products, setProducts] = useState([])
  const [activeProduct, setActiveProduct] = useState(null)

  useEffect(() => {
    if (!['showroom', 'vibes'].includes(surface)) return undefined
    let cancelled = false
    api
      .getMonetizationDiscovery({ surface, search, limit: 8 })
      .then((res) => {
        if (!cancelled) setProducts(Array.isArray(res?.products) ? res.products : [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [surface, search])

  if (!['showroom', 'vibes'].includes(surface) || products.length === 0) return null

  return (
    <>
      <section
        aria-label="Premium productions"
        className="space-y-2.5 border-y border-black/10 py-3"
      >
        <div className="flex items-center justify-between gap-2 px-1">
          <p className="text-[12.5px] font-black tracking-tight text-black">
            Premium productions
          </p>
          <Link to="/monetization?tab=library" className="text-[11.5px] font-bold text-[#0A13E6] hover:underline whitespace-nowrap">
            Manage in Monetization
          </Link>
        </div>

        <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1 px-1">
          {products.map((product) => {
            const price = lowestPrice(product)
            const unlocked = Boolean(
              product.access?.is_creator || product.access?.has_video_access || product.access?.has_series_sub,
            )
            return (
              <article
                key={product.id}
                className="group w-[220px] shrink-0 overflow-hidden rounded-xl border border-black/15 bg-white"
              >
                <button
                  type="button"
                  onClick={() => setActiveProduct(product)}
                  className="block w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
                >
                  <div className="relative aspect-video bg-[#111521] overflow-hidden">
                    {product.poster_url ? (
                      <img
                        src={product.poster_url}
                        alt={product.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#182042] px-3 text-center text-[11px] font-semibold text-white/80">
                        <span className="line-clamp-2">{product.title}</span>
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 pb-2 pt-6 text-[10.5px] font-bold text-white">
                      <span className="inline-flex items-center gap-1">
                        {unlocked ? <Play size={11} fill="currentColor" aria-hidden="true" /> : <Lock size={11} aria-hidden="true" />}
                        {unlocked ? 'Unlocked' : 'Paid'}
                      </span>
                      {price != null && !unlocked && (
                        <span className="tabular-nums">From {fmtNgn(price)}</span>
                      )}
                    </div>
                  </div>
                  <div className="p-2.5 space-y-0.5">
                    <p className="truncate text-[13px] font-bold text-black">{product.title}</p>
                    <p className="truncate text-[11px] text-black/55">
                      {product.category_label} · <span className="italic">^{product.creator_username}</span>
                    </p>
                  </div>
                </button>
              </article>
            )
          })}
        </div>
      </section>

      {activeProduct && (
        <PremiumProductViewer
          productId={activeProduct.id}
          initialProduct={activeProduct}
          onClose={() => setActiveProduct(null)}
          onUnlocked={() => {
            api.getMonetizationDiscovery({ surface, search, limit: 8 })
              .then((res) => setProducts(Array.isArray(res?.products) ? res.products : []))
              .catch(() => {})
          }}
        />
      )}
    </>
  )
}
