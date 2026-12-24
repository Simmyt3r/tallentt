import { useEffect, useState } from 'react'
import { Flag, X } from 'lucide-react'
import { api } from '../lib/api.js'
import { COPYRIGHT_REASONS } from '../../shared/monetization.js'

export default function CopyrightReportModal({ product, onClose, onSubmitted }) {
  const [reasonKey, setReasonKey] = useState(COPYRIGHT_REASONS[0].key)
  const [statement, setStatement] = useState('')
  const [evidenceInput, setEvidenceInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!product) return undefined
    setReasonKey(COPYRIGHT_REASONS[0].key)
    setStatement('')
    setEvidenceInput('')
    setError('')
    setSubmitting(false)
    const onKey = (e) => {
      if (e.key === 'Escape' && !submitting) onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [product, submitting, onClose])

  if (!product) return null

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (submitting) return
    if (statement.trim().length < 15) {
      setError('Describe the suspected infringement or ownership claim (at least 15 characters).')
      return
    }
    const evidenceUrls = evidenceInput
      .split(/[\n,]+/)
      .map((item) => item.trim())
      .filter(Boolean)

    setSubmitting(true)
    setError('')
    try {
      const res = await api.monetizationAction({
        action: 'copyright_report',
        product_id: product.id,
        reason_key: reasonKey,
        statement: statement.trim(),
        evidence_urls: evidenceUrls,
      })
      onSubmitted?.(res.report)
      onClose?.()
    } catch (err) {
      setError(err?.message || 'Could not submit report.')
      setSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="copyright-report-title"
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
      onClick={() => { if (!submitting) onClose?.() }}
    >
      <div
        className="w-full max-w-[480px] rounded-t-3xl sm:rounded-2xl border border-black/15 bg-white shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-black/10 px-5 py-4">
          <div className="flex items-center gap-2 min-w-0">
            <Flag size={17} className="text-red-600 shrink-0" aria-hidden="true" />
            <h2 id="copyright-report-title" className="truncate text-[15px] font-black text-black">
              Report copyright or piracy
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close report dialog"
            className="grid h-9 w-9 place-items-center rounded-full border border-black/15 text-black/70 hover:bg-black/[0.04]"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-[12.5px] text-black/65">
            Product: <strong className="text-black">{product.title}</strong>. Valid reports temporarily hold disputed payouts while our team reviews the claim.
          </p>

          <div className="space-y-1">
            <label htmlFor="cr-reason" className="block text-[12.5px] font-bold text-black">
              Reason
            </label>
            <select
              id="cr-reason"
              value={reasonKey}
              onChange={(e) => setReasonKey(e.target.value)}
              className="w-full rounded-xl border border-black/20 bg-white px-3 py-2.5 text-[13px] focus:border-[#0A13E6] focus:outline-none"
            >
              {COPYRIGHT_REASONS.map((r) => (
                <option key={r.key} value={r.key}>{r.label}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="cr-statement" className="block text-[12.5px] font-bold text-black">
              Claim details
            </label>
            <textarea
              id="cr-statement"
              rows={4}
              value={statement}
              onChange={(e) => setStatement(e.target.value)}
              placeholder="Explain why you believe this production infringes copyright, piracy policy, or ownership rights…"
              className="w-full rounded-xl border border-black/20 px-3 py-2.5 text-[13px] focus:border-[#0A13E6] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="cr-evidence" className="block text-[12.5px] font-bold text-black">
              Supporting evidence links <span className="font-normal text-black/45">(optional)</span>
            </label>
            <textarea
              id="cr-evidence"
              rows={2}
              value={evidenceInput}
              onChange={(e) => setEvidenceInput(e.target.value)}
              placeholder="Paste one or more https:// links separated by commas or new lines"
              className="w-full rounded-xl border border-black/20 px-3 py-2 text-[12.5px] focus:border-[#0A13E6] focus:outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-[12.5px] font-semibold text-red-700">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-10 rounded-full border border-black/20 px-4 text-[12.5px] font-bold text-black/75 hover:bg-black/[0.04]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-10 rounded-full bg-red-600 px-5 text-[12.5px] font-bold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {submitting ? 'Submitting…' : 'Submit report'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
