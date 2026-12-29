import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeftRight,
  Briefcase,
  CalendarDays,
  Handshake,
  Scale,
  Sparkles,
} from 'lucide-react'
import Opportunities from './Opportunities.jsx'
import GlobalCalendar from './GlobalCalendar.jsx'

/**
 * My Desk is the dedicated bottom-navigation workspace combining:
 * 1. Engagement Opportunity Management System (EOMS) — all 11 engagement types & lifecycles
 * 2. Global Calendar — Public, Restricted, and Private schedules synced from EOMS
 * Plus contextual shortcuts to Deals, Negotiation Centre, and Dispute Centre.
 */
export default function MyDesk() {
  const [params, setParams] = useSearchParams()
  const initialTab = params.get('tab') === 'calendar' ? 'calendar' : 'eoms'
  const [tab, setTab] = useState(initialTab)

  useEffect(() => {
    const paramTab = params.get('tab')
    if (paramTab === 'calendar' || paramTab === 'eoms') {
      setTab(paramTab)
    }
  }, [params])

  function selectTab(nextTab) {
    setTab(nextTab)
    const next = new URLSearchParams(params)
    next.set('tab', nextTab)
    setParams(next, { replace: true })
  }

  return (
    <main className="mx-auto max-w-[1120px] space-y-5 pb-16">
      <header className="space-y-3 border-b border-black/10 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-[24px] font-black tracking-tight text-black sm:text-[28px]">
              <Briefcase size={24} className="text-[#0A13E6]" aria-hidden="true" />
              My Desk
            </h1>
            <p className="max-w-[66ch] text-[13px] leading-relaxed text-black/65">
              Your unified workspace for managing opportunities across all 11 engagement types (EOMS) and your synced Global Calendar schedules.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/deals"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 text-[12px] font-bold text-black/80 hover:border-[#0A13E6] hover:text-[#0A13E6]"
            >
              <Handshake size={14} aria-hidden="true" /> Deals
            </Link>
            <Link
              to="/negotiations"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 text-[12px] font-bold text-black/80 hover:border-[#0A13E6] hover:text-[#0A13E6]"
            >
              <ArrowLeftRight size={14} aria-hidden="true" /> Negotiations
            </Link>
            <Link
              to="/disputes"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 text-[12px] font-bold text-black/80 hover:border-[#0A13E6] hover:text-[#0A13E6]"
            >
              <Scale size={14} aria-hidden="true" /> Disputes
            </Link>
            <Link
              to="/matches"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#0A13E6]/30 bg-[#EEF1FF] px-3.5 text-[12px] font-bold text-[#0A13E6] hover:bg-[#0A13E6] hover:text-white transition-colors"
            >
              <Sparkles size={14} aria-hidden="true" /> My Matches
            </Link>
          </div>
        </div>

        <nav aria-label="My Desk sections" className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => selectTab('eoms')}
            aria-pressed={tab === 'eoms'}
            className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-[12.5px] font-bold transition ${
              tab === 'eoms'
                ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                : 'border-black/15 bg-white text-black hover:border-[#0A13E6]'
            }`}
          >
            <Briefcase size={15} aria-hidden="true" />
            Opportunities (EOMS)
          </button>
          <button
            type="button"
            onClick={() => selectTab('calendar')}
            aria-pressed={tab === 'calendar'}
            className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-4 text-[12.5px] font-bold transition ${
              tab === 'calendar'
                ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                : 'border-black/15 bg-white text-black hover:border-[#0A13E6]'
            }`}
          >
            <CalendarDays size={15} aria-hidden="true" />
            Global Calendar
          </button>
        </nav>
      </header>

      <section aria-label={tab === 'eoms' ? 'Opportunities workspace' : 'Global Calendar workspace'}>
        {tab === 'eoms' ? <Opportunities /> : <GlobalCalendar />}
      </section>
    </main>
  )
}
