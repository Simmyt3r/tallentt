import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Award, BarChart3, Crown, IdCard, ShieldCheck, Star } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { ENGAGEMENT_TYPE_LABELS } from '../../shared/ecosystem.js'

/**
 * My Rankings lives under My Profile.
 * Displays personal ranking, progress, verified engagement rating breakdowns,
 * and recognition indicators directly from existing approved Orbit, Work Pass,
 * Vault, and Hall of Fame records — zero duplicate scoring logic.
 */
export default function MyRankings() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoading(true)
    ecosystemApi.getMyRankings()
      .then((res) => { if (active) setData(res) })
      .catch((err) => { if (active) setError(err.message || 'Could not load ranking summary.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const orbit = data?.orbit || null
  const ratings = data?.ratings || { categories: [], total_verified: 0 }
  const stats = data?.stats || { vault_items: 0, hall_of_fame_awards: 0, active_niches: 0 }

  return (
    <main className="mx-auto max-w-[920px] space-y-6 pb-16">
      <header className="space-y-2 border-b border-black/10 pb-4">
        <Link
          to="/profile"
          className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to My Profile
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h1 className="flex items-center gap-2 text-[24px] font-black tracking-tight text-black sm:text-[28px]">
              <BarChart3 size={24} className="text-[#0A13E6]" aria-hidden="true" />
              My Rankings
            </h1>
            <p className="max-w-[62ch] text-[13px] text-black/65">
              Personal standing, progress indicators, and verified engagement quality derived from existing Chombutar scoring records.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/vault"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-black/15 bg-white px-3.5 text-[12px] font-bold text-black/80 hover:border-[#0A13E6]"
            >
              <ShieldCheck size={14} aria-hidden="true" /> My Vault
            </Link>
            {user?.username && (
              <Link
                to={`/work-pass/${encodeURIComponent(user.username)}`}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#0A13E6]/30 bg-[#EEF1FF] px-3.5 text-[12px] font-bold text-[#0A13E6]"
              >
                <IdCard size={14} aria-hidden="true" /> Niche Card
              </Link>
            )}
          </div>
        </div>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-[12.5px] font-semibold text-red-700">
          {error}
        </p>
      )}

      {loading ? (
        <p className="py-12 text-center text-[13px] text-black/50">Loading your ranking summary…</p>
      ) : (
        <div className="space-y-6">
          <section aria-label="Personal standing overview" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-black/10 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-black/45">Orbit Score</p>
              <p className="mt-1 text-[28px] font-black text-[#0A13E6]">
                {orbit?.total_score ?? orbit?.score ?? 0}
              </p>
              <p className="text-[11px] text-black/55">
                {orbit?.tier || orbit?.rank_label || 'Active subscriber'}
              </p>
            </div>
            <div className="rounded-2xl border border-black/10 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-black/45">Verified Ratings</p>
              <p className="mt-1 text-[28px] font-black text-black">
                {ratings.total_verified ?? 0}
              </p>
              <p className="text-[11px] text-black/55">Across completed engagements</p>
            </div>
            <div className="rounded-2xl border border-black/10 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-black/45">My Vault Items</p>
              <p className="mt-1 text-[28px] font-black text-black">{stats.vault_items}</p>
              <p className="text-[11px] text-black/55">Saved trophies &amp; honours</p>
            </div>
            <div className="rounded-2xl border border-black/10 bg-white p-4">
              <p className="text-[11px] font-bold uppercase tracking-wide text-black/45">Hall of Fame</p>
              <p className="mt-1 text-[28px] font-black text-[#7A5200]">{stats.hall_of_fame_awards}</p>
              <p className="text-[11px] text-black/55">Awarded distinctions</p>
            </div>
          </section>

          <section aria-label="Rating breakdown by engagement type" className="rounded-2xl border border-black/10 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[16px] font-black text-black">
                <Star size={16} className="text-[#0A13E6]" aria-hidden="true" />
                Engagement Rating Categories
              </h2>
              <span className="text-[11px] font-medium text-black/50">
                Separate per engagement type — no misleading universal average
              </span>
            </div>

            {Array.isArray(ratings.categories) && ratings.categories.length > 0 ? (
              <div className="grid gap-3 sm:grid-cols-2">
                {ratings.categories.map((cat) => (
                  <div key={cat.engagement_type} className="rounded-xl border border-black/10 bg-[#FAFAF8] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[13px] font-bold text-black">
                        {ENGAGEMENT_TYPE_LABELS[cat.engagement_type] || cat.engagement_type}
                      </p>
                      <span className="text-[12px] font-black text-[#0A13E6]">
                        {cat.display_average != null ? `${Number(cat.display_average).toFixed(1)} ★` : `${cat.count} rating${cat.count === 1 ? '' : 's'}`}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-black/55">
                      {cat.count} verified rating{cat.count === 1 ? '' : 's'}
                      {cat.low_sample_warning ? ' · Low sample' : ''}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="rounded-xl bg-[#FAFAF8] p-4 text-[12.5px] text-black/60">
                Complete engagements in EOMS, Showroom, or Bentofield to build verified category ratings.
              </p>
            )}
          </section>

          <section aria-label="Orbit score separation notice" className="grid gap-3 sm:grid-cols-2">
            <Link
              to="/hall-of-fame"
              className="flex items-start gap-3 rounded-2xl border border-black/10 bg-white p-4 hover:border-[#7A5200] transition-colors"
            >
              <Crown size={20} className="mt-0.5 shrink-0 text-[#7A5200]" aria-hidden="true" />
              <div>
                <h3 className="text-[14px] font-black text-black">Hall of Fame</h3>
                <p className="mt-0.5 text-[12px] text-black/60">
                  Separate public recognition destination under Explore governed by formal award criteria.
                </p>
              </div>
            </Link>
            <div className="flex items-start gap-3 rounded-2xl border border-black/10 bg-[#FAFAF8] p-4">
              <Award size={20} className="mt-0.5 shrink-0 text-[#0A13E6]" aria-hidden="true" />
              <div>
                <h3 className="text-[14px] font-black text-black">Transparent Scoring</h3>
                <p className="mt-0.5 text-[12px] text-black/60">
                  {data?.source_note || 'Calculated strictly from your existing approved Orbit, Work Pass, and verified engagement records.'}
                </p>
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
