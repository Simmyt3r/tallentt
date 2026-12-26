// Path: src/pages/HallOfFame.jsx
// Part IX §33.2 & §34–35: Strictly separated public Hall of Fame destination under Explore.
// Displays the 6 approved categories, version-controlled award rules, provenance,
// recognition distinctions, and independent appeals link.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Award, Crown, Scale, ShieldCheck } from 'lucide-react'
import { ecosystemApi } from '../lib/api.js'
import { HALL_OF_FAME_CATEGORIES, RECOGNITION_DISTINCTIONS } from '../../shared/ecosystem.js'

const DISTINCTION_LABELS = Object.fromEntries(RECOGNITION_DISTINCTIONS.map((d) => [d.key, d.label]))

export default function HallOfFame() {
  const [selectedCategory, setSelectedCategory] = useState(HALL_OF_FAME_CATEGORIES[0].key)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [appealOpen, setAppealOpen] = useState(false)
  const [appealGrounds, setAppealGrounds] = useState('')
  const [appealNotice, setAppealNotice] = useState('')

  useEffect(() => {
    setLoading(true)
    ecosystemApi.getHallOfFameByCategories()
      .then((res) => setData(res))
      .catch((err) => setError(err.message || 'Could not load Hall of Fame.'))
      .finally(() => setLoading(false))
  }, [])

  async function submitAppeal(e) {
    e.preventDefault()
    setAppealNotice('')
    setError('')
    try {
      await ecosystemApi.submitGovernanceAppeal({ grounds: appealGrounds })
      setAppealNotice('Your appeal has been logged for review by the Independent Appeals Review Unit.')
      setAppealGrounds('')
      setAppealOpen(false)
    } catch (err) {
      setError(err.message || 'Could not submit appeal.')
    }
  }

  const activeCategoryMeta = HALL_OF_FAME_CATEGORIES.find((c) => c.key === selectedCategory)
  const awards = data?.awards_by_category?.[selectedCategory] || []

  return (
    <main className="mx-auto max-w-[1040px] space-y-5 pb-16">
      <header className="space-y-2 border-b border-black/10 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link to="/explore" className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline">
            <ArrowLeft size={14} /> Back to Explore
          </Link>
          <div className="flex items-center gap-2">
            <Link to="/vault" className="inline-flex min-h-9 items-center rounded-full border border-black/15 px-3.5 text-[12px] font-bold hover:border-[#0A13E6]">
              Open My Vault
            </Link>
            <button
              type="button"
              onClick={() => setAppealOpen(true)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-black/15 px-3.5 text-[12px] font-bold hover:border-[#0A13E6]"
            >
              <Scale size={14} /> Independent Appeals
            </button>
          </div>
        </div>
        <h1 className="flex items-center gap-2 text-[24px] font-black tracking-tight sm:text-[28px]">
          <Crown size={24} className="text-[#7A5200]" /> Hall of Fame
        </h1>
        <p className="max-w-[68ch] text-[13px] text-black/65">
          Public recognition governed by award-specific eligibility, evidence, and version-controlled rules across six approved categories. Separate from personal My Vault rooms and Engagement Ratings.
        </p>
      </header>

      <nav aria-label="Hall of Fame categories" className="flex flex-wrap gap-2">
        {HALL_OF_FAME_CATEGORIES.map((cat) => (
          <button
            key={cat.key}
            type="button"
            onClick={() => setSelectedCategory(cat.key)}
            aria-pressed={selectedCategory === cat.key}
            className={`min-h-10 rounded-full border px-4 text-[12px] font-bold transition ${
              selectedCategory === cat.key
                ? 'border-[#7A5200] bg-[#7A5200] text-white'
                : 'border-black/15 bg-white text-black hover:border-[#7A5200]'
            }`}
          >
            {cat.label} ({data?.awards_by_category?.[cat.key]?.length || 0})
          </button>
        ))}
      </nav>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] font-semibold text-red-700">{error}</p>}
      {appealNotice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3 text-[12px] font-bold text-[#0A13E6]">{appealNotice}</p>}

      <section className="rounded-2xl border border-black/10 bg-[#FAFAF8] p-4">
        <h2 className="text-[16px] font-black text-black">{activeCategoryMeta?.label}</h2>
        <p className="mt-1 text-[12.5px] text-black/65">{activeCategoryMeta?.description}</p>
      </section>

      {loading ? (
        <p className="py-10 text-center text-[13px] text-black/50">Loading Hall of Fame…</p>
      ) : awards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-black/20 bg-white p-8 text-center">
          <Award size={28} className="mx-auto text-black/30" />
          <p className="mt-2 text-[14px] font-bold text-black">No awards issued in {activeCategoryMeta?.label} yet.</p>
          <p className="mt-1 text-[12px] text-black/60">
            Awards are published only when verified evidence satisfies this category&apos;s published criteria.
          </p>
        </div>
      ) : (
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {awards.map((award) => (
            <article key={award.id} className="space-y-2.5 rounded-2xl border border-black/15 bg-white p-4">
              <div className="flex items-center justify-between text-[11px] font-bold">
                <span className="text-[#7A5200]">{award.period_label}</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#EEF1FF] px-2.5 py-0.5 text-[10px] text-[#0A13E6]">
                  <ShieldCheck size={11} /> {DISTINCTION_LABELS[award.recognition_kind] || award.recognition_kind}
                </span>
              </div>
              <h3 className="text-[15px] font-black text-black">{award.title}</h3>
              <p className="text-[12px] font-bold text-[#0A13E6]">
                <Link to={`/profile/${encodeURIComponent(award.username)}`} className="hover:underline">
                  {award.full_name} (@{award.username})
                </Link>
              </p>
              {award.niche_label && <p className="text-[11px] text-black/60">Niche: {award.niche_label}</p>}
              <p className="text-[11px] text-black/55">
                Issuer: {(award.provenance?.issuers || ['ChombuTar']).join(', ')} · Rule v{award.rule_version}
              </p>
            </article>
          ))}
        </div>
      )}

      {appealOpen && (
        <div role="dialog" aria-modal="true" aria-label="Submit Independent Appeal" className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <form onSubmit={submitAppeal} className="w-full max-w-[480px] space-y-4 rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-[16px] font-black">Independent Appeals Review Unit</h2>
            <p className="text-[12px] text-black/65">
              Appeals are reviewed by conflict-free officers separate from original investigators and decision-makers. Written reasons accompany every decision.
            </p>
            <textarea
              required
              minLength={15}
              rows={4}
              value={appealGrounds}
              onChange={(e) => setAppealGrounds(e.target.value)}
              placeholder="Describe your appeal grounds and supporting evidence…"
              className="w-full rounded-xl border border-black/15 p-3 text-[12.5px]"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAppealOpen(false)} className="min-h-10 rounded-full border border-black/15 px-4 text-[12px] font-bold">
                Cancel
              </button>
              <button type="submit" className="min-h-10 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white">
                Submit appeal
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  )
}
