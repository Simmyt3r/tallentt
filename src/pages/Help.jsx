import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowRight, CircleHelp } from 'lucide-react'
import CompactPageHeader from '../components/CompactPageHeader.jsx'
import { HELP_CATEGORIES, PLATFORM_HELP_TOPICS } from '../data/helpTopics.js'

export default function Help() {
  const location = useLocation()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')

  useEffect(() => {
    const hashId = location.hash ? location.hash.slice(1) : ''
    if (!hashId) return
    const target = document.getElementById(hashId)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash])

  const normalized = query.trim().toLowerCase()
  const visibleTopics = PLATFORM_HELP_TOPICS.filter((topic) => {
    if (category !== 'all' && topic.category !== category) return false
    if (!normalized) return true
    return (
      topic.title.toLowerCase().includes(normalized) ||
      topic.summary.toLowerCase().includes(normalized) ||
      topic.body.toLowerCase().includes(normalized)
    )
  })

  return (
    <main className="mx-auto max-w-4xl space-y-6 pb-12">
      <CompactPageHeader
        title="Help & Guides"
        icon={CircleHelp}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Search help topics…"
        searchLabel="Search help topics"
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter help topics by category">
        {HELP_CATEGORIES.map((item) => {
          const active = category === item.id
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={active}
              onClick={() => setCategory(item.id)}
              className={`min-h-10 rounded-xl border px-3.5 text-[12px] font-bold transition-colors ${
                active
                  ? 'border-[#0A13E6] bg-[#0A13E6] text-white'
                  : 'border-black/15 bg-white text-black/75 hover:border-black/30'
              }`}
            >
              {item.label}
            </button>
          )
        })}
      </div>

      {visibleTopics.length === 0 ? (
        <div className="rounded-2xl border border-black/10 bg-white p-6 text-center text-[13px] text-black/60">
          No predefined help topics matched &ldquo;{query}&rdquo;.
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {visibleTopics.map((topic) => (
            <article
              key={topic.id}
              id={topic.id}
              className="flex flex-col justify-between rounded-2xl border border-black/10 bg-white p-5 space-y-3 scroll-mt-24"
            >
              <div className="space-y-1.5">
                <h2 className="text-[15px] font-black text-[#111837]">{topic.title}</h2>
                <p className="text-[12px] font-semibold text-[#0A13E6]">{topic.summary}</p>
                <p className="text-[12.5px] leading-relaxed text-black/70">{topic.body}</p>
              </div>
              {topic.actionTo && (
                <div className="pt-1">
                  <Link
                    to={topic.actionTo}
                    className="inline-flex min-h-9 items-center gap-1.5 text-[12px] font-bold text-[#0A13E6] hover:underline"
                  >
                    {topic.actionLabel}
                    <ArrowRight size={14} aria-hidden="true" />
                  </Link>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </main>
  )
}
