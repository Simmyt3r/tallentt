import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, ArrowRight, LayoutGrid, MessageSquareHeart, Store } from 'lucide-react'
import { useAuth } from '../context/AuthContext.jsx'
import WorkPassNavIcon from '../components/WorkPassNavIcon.jsx'
import WorkPassDrawer from '../components/WorkPassDrawer.jsx'

const INTERFACES = [
  {
    to: '/showroom',
    title: 'Showroom',
    subtitle: 'Talent showcases, Global & Cascade views, and Reels.',
    action: 'Open Showroom',
    icon: Store,
    accent: 'bg-[#0A13E6] text-white',
    hoverBorder: 'hover:border-[#0A13E6]',
  },
  {
    to: '/bento',
    title: 'Bentofield',
    subtitle: 'Commercial cards, paid bookings, negotiations, and escrow.',
    action: 'Open Bentofield',
    icon: LayoutGrid,
    accent: 'bg-black text-white',
    hoverBorder: 'hover:border-black',
  },
  {
    to: '/vibes',
    title: 'Hits & Vibes',
    subtitle: 'Community updates, conversations, and instant sharing.',
    action: 'Open Hits & Vibes',
    icon: MessageSquareHeart,
    accent: 'bg-[#1D2B8F] text-white',
    hoverBorder: 'hover:border-[#1D2B8F]',
  },
]

export default function Explore() {
  const { user } = useAuth()
  const [workPassOpen, setWorkPassOpen] = useState(false)

  return (
    <main className="mx-auto max-w-[920px] space-y-6 pb-16">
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
        <p className="max-w-[60ch] text-[13.5px] leading-relaxed text-black/65">
          Step into any of the three independent ChombuTar interfaces. Each space keeps its own layout, tools, and workflows.
        </p>
      </header>

      <section aria-label="Independent ChombuTar interfaces" className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        {INTERFACES.map(({ to, title, subtitle, action, icon: Icon, accent, hoverBorder }) => (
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

      {/* Independent feature — explicitly separate from the three content pillars */}
      <section
        aria-label="Niche Card"
        className="flex flex-col gap-4 rounded-2xl border-[1.5px] border-black/15 bg-[#FAFAF8] p-5 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3.5 min-w-0">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-[#D9DFFA] bg-[#E9ECFF] text-[#0A13E6]">
            <WorkPassNavIcon size={26} />
          </span>
          <div className="min-w-0 space-y-1">
            <h2 className="text-[16px] font-black text-black">Niche Card</h2>
            <p className="max-w-[54ch] text-[13px] leading-relaxed text-black/65">
              Your portable talent identity and verification card — separate from the Showroom, Bentofield, and Hits &amp; Vibes feeds.
            </p>
          </div>
        </div>

        {user?.username ? (
          <button
            type="button"
            onClick={() => setWorkPassOpen(true)}
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white transition hover:bg-black"
          >
            Open Niche Card
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        ) : (
          <Link
            to="/auth?next=%2Fexplore"
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0A13E6] px-5 text-[13px] font-bold text-white transition hover:bg-black"
          >
            Sign in for Niche Card
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        )}
      </section>

      {workPassOpen && user?.username && (
        <WorkPassDrawer username={user.username} onClose={() => setWorkPassOpen(false)} />
      )}
    </main>
  )
}
