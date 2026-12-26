// Path: src/components/ContextualMatchesRail.jsx
// Part VII §21.3: Non-intrusive contextual recommendation strip for Showroom,
// Bentofield, and Hits & Vibes — reuses authoritative EOMS records (no duplicates).
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Sparkles } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'

export default function ContextualMatchesRail({ surface = 'showroom' }) {
  const { user } = useAuth()
  const [items, setItems] = useState([])

  useEffect(() => {
    if (!user) return
    let active = true
    ecosystemApi.getContextualMatches(surface)
      .then((res) => { if (active) setItems(res.items || []) })
      .catch(() => {})
    return () => { active = false }
  }, [user, surface])

  if (!user || items.length === 0) return null

  return (
    <aside aria-label="Matched opportunities for you" className="mb-4 rounded-2xl border border-[#CDD3FF] bg-[#F7F8FF] p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[12px] font-black text-[#0A13E6]">
          <Sparkles size={14} /> Matched for you
        </span>
        <Link to="/matches" className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0A13E6] hover:underline">
          View My Matches <ArrowRight size={12} />
        </Link>
      </div>
      <div className="flex gap-2.5 overflow-x-auto pb-1">
        {items.map((item) => (
          <Link
            key={item.recommendation_id}
            to={`/opportunities?id=${encodeURIComponent(item.opportunity_id)}`}
            className="min-w-[210px] max-w-[240px] shrink-0 rounded-xl border border-black/10 bg-white p-2.5 transition hover:border-[#0A13E6]"
          >
            <div className="flex items-center justify-between gap-1 text-[10px] font-bold">
              <span className="truncate text-[#0A13E6]">{item.match_category_label}</span>
              {item.is_sponsored && <span className="text-amber-700">Sponsored</span>}
            </div>
            <p className="mt-1 truncate text-[12.5px] font-black text-black">{item.title}</p>
            <p className="truncate text-[10.5px] text-black/55">{item.engagement_type.replace(/_/g, ' ')} · {item.delivery_mode}</p>
          </Link>
        ))}
      </div>
    </aside>
  )
}
