import { useLayoutEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  Crown,
  LayoutGrid,
  MessageSquareHeart,
  Sparkles,
  Store,
} from 'lucide-react'

// Preserve Explore scroll position when returning from a destination interface.
let exploreScrollY = 0

/**
 * Explore serves as the central hub for independent Chombutar interfaces.
 * Contains EXACTLY FIVE approved destinations:
 * 1. Showroom
 * 2. Bentofield
 * 3. Hits & Vibes
 * 4. My Matches
 * 5. Hall of Fame
 */
const EXPLORE_DESTINATIONS = [
  {
    to: '/showroom',
    title: 'Showroom',
    subtitle: 'Talent showcase and discovery across niches, Global & Cascade views, and Reels.',
    icon: Store,
    accent: 'bg-[#0A13E6] text-white',
    hoverBorder: 'hover:border-[#0A13E6]',
  },
  {
    to: '/bento',
    title: 'Bentofield',
    subtitle: 'Paid bookings, commercial opportunities, talent promotion, and escrow workflows.',
    icon: LayoutGrid,
    accent: 'bg-black text-white',
    hoverBorder: 'hover:border-black',
  },
  {
    to: '/vibes',
    title: 'Hits & Vibes',
    subtitle: 'Social updates, community conversations, and interactive engagement.',
    icon: MessageSquareHeart,
    accent: 'bg-[#1D2B8F] text-white',
    hoverBorder: 'hover:border-[#1D2B8F]',
  },
  {
    to: '/matches',
    title: 'My Matches',
    subtitle: 'Personalised discovery and recommendations across all 11 Chombutar engagement types.',
    icon: Sparkles,
    accent: 'bg-[#0A13E6] text-white',
    hoverBorder: 'hover:border-[#0A13E6]',
  },
  {
    to: '/hall-of-fame',
    title: 'Hall of Fame',
    subtitle: 'Six formal award categories governed by published eligibility and evidence rules.',
    icon: Crown,
    accent: 'bg-[#7A5200] text-white',
    hoverBorder: 'hover:border-[#7A5200]',
  },
]

export default function Explore() {
  useLayoutEffect(() => {
    const raf = requestAnimationFrame(() => {
      if (exploreScrollY > 0) {
        window.scrollTo({ top: exploreScrollY, behavior: 'instant' })
      }
    })
    return () => {
      cancelAnimationFrame(raf)
      exploreScrollY = window.scrollY
    }
  }, [])

  return (
    <main className="mx-auto max-w-[980px] space-y-6 pb-16">
      <header className="border-b border-black/10 pb-3">
        <h1 className="text-[24px] font-black tracking-tight text-black sm:text-[28px]">
          Explore
        </h1>
      </header>

      <section
        aria-label="Explore destinations"
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {EXPLORE_DESTINATIONS.map(({ to, title, subtitle, icon: Icon, accent, hoverBorder }) => (
          <Link
            key={to}
            to={to}
            onClick={() => {
              exploreScrollY = window.scrollY
            }}
            className={`group flex flex-col gap-3.5 rounded-2xl border-[1.5px] border-black/15 bg-white p-5 transition-colors ${hoverBorder} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]`}
          >
            <span className={`grid h-12 w-12 place-items-center rounded-xl ${accent}`}>
              <Icon size={22} aria-hidden="true" />
            </span>
            <div className="space-y-1">
              <h2 className="text-[18px] font-black tracking-tight text-black">
                {title}
              </h2>
              <p className="text-[13px] leading-relaxed text-black/65">
                {subtitle}
              </p>
            </div>
          </Link>
        ))}
      </section>
    </main>
  )
}
