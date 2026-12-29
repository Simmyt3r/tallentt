import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Crown,
  LayoutGrid,
  MessageSquareHeart,
  Sparkles,
  Store,
} from 'lucide-react'

/**
 * Explore serves as the central discovery and engagement destination.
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
    action: 'Open Showroom',
    icon: Store,
    accent: 'bg-[#0A13E6] text-white',
    hoverBorder: 'hover:border-[#0A13E6]',
  },
  {
    to: '/bento',
    title: 'Bentofield',
    subtitle: 'Paid bookings, commercial opportunities, talent promotion, and escrow workflows.',
    action: 'Open Bentofield',
    icon: LayoutGrid,
    accent: 'bg-black text-white',
    hoverBorder: 'hover:border-black',
  },
  {
    to: '/vibes',
    title: 'Hits & Vibes',
    subtitle: 'Social updates, community conversations, and interactive engagement.',
    action: 'Open Hits & Vibes',
    icon: MessageSquareHeart,
    accent: 'bg-[#1D2B8F] text-white',
    hoverBorder: 'hover:border-[#1D2B8F]',
  },
  {
    to: '/matches',
    title: 'My Matches',
    subtitle: 'Personalised discovery and recommendations across all 11 Chombutar engagement types.',
    action: 'Open My Matches',
    icon: Sparkles,
    accent: 'bg-[#0A13E6] text-white',
    hoverBorder: 'hover:border-[#0A13E6]',
  },
  {
    to: '/hall-of-fame',
    title: 'Hall of Fame',
    subtitle: 'Six formal award categories governed by published eligibility and evidence rules.',
    action: 'Open Hall of Fame',
    icon: Crown,
    accent: 'bg-[#7A5200] text-white',
    hoverBorder: 'hover:border-[#7A5200]',
  },
]

export default function Explore() {
  return (
    <main className="mx-auto max-w-[980px] space-y-6 pb-16">
      <header className="space-y-2 border-b border-black/10 pb-4">
        <Link
          to="/home"
          className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Home
        </Link>
        <h1 className="text-[24px] font-black tracking-tight text-black sm:text-[28px]">
          Explore
        </h1>
        <p className="max-w-[62ch] text-[13.5px] leading-relaxed text-black/65">
          Discover showcases, commercial bookings, community conversations, personalised matches, and Hall of Fame honours.
        </p>
      </header>

      <section
        aria-label="Explore destinations"
        className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
      >
        {EXPLORE_DESTINATIONS.map(({ to, title, subtitle, action, icon: Icon, accent, hoverBorder }) => (
          <Link
            key={to}
            to={to}
            className={`group flex flex-col justify-between gap-6 rounded-2xl border-[1.5px] border-black/15 bg-white p-5 transition-colors ${hoverBorder} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]`}
          >
            <div className="space-y-3.5">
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
            </div>
            <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-[#0A13E6]">
              {action}
              <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          </Link>
        ))}
      </section>
    </main>
  )
}
