import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Flag, X } from 'lucide-react'

const REASONS = [
  { id: 'spam', label: 'Spam or misleading' },
  { id: 'harassment', label: 'Harassment or abuse' },
  { id: 'unsafe', label: 'Unsafe or harmful content' },
  { id: 'other', label: 'Other' },
]

export default function VibesReportDialog({ post, onClose, onSubmit }) {
  const [reason, setReason] = useState('spam')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const closeRef = useRef(null)

  useEffect(() => {
    const oldOverflow = document.body.style.overflow
    const prior = document.activeElement
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus()
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = oldOverflow
      if (prior?.isConnected) prior.focus?.()
    }
  }, [onClose])

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await onSubmit(reason)
      onClose()
    } catch (err) {
      setError(err?.message || 'Could not report this post.')
      setBusy(false)
    }
  }

  return createPortal(
    <div
      role="presentation"
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
      className="fixed inset-0 z-[120] flex items-end justify-center bg-[#090F30]/75 p-0 backdrop-blur-[3px] sm:items-center sm:p-4"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Report this Vibe"
        className="flex max-h-[88dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-t-[24px] border border-[#DCE1FF] bg-[#F7F3EB] shadow-2xl sm:rounded-[24px]"
      >
        <header className="flex items-center gap-3 border-b border-[#E2E6FA] bg-white p-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-red-50 text-red-600">
            <Flag size={18} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-black text-[#121936]">Report Vibe</h2>
            <p className="truncate text-[11px] text-black/50">
              Flag post by {post.full_name || post.username}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="grid h-10 w-10 place-items-center rounded-full border border-black/10 text-[#17203C] hover:bg-black/5"
          >
            <X size={18} />
          </button>
        </header>
        <form onSubmit={submit} className="space-y-3 p-4">
          <fieldset className="space-y-2">
            <legend className="text-[11px] font-bold uppercase tracking-wider text-black/55">
              Select a reason
            </legend>
            {REASONS.map((item) => (
              <label
                key={item.id}
                className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-white px-3 py-2 text-[13px] font-semibold transition ${
                  reason === item.id
                    ? 'border-[#0A13E6] text-[#0A13E6]'
                    : 'border-black/10 text-black/80 hover:border-black/25'
                }`}
              >
                <input
                  type="radio"
                  name="vibe-report-reason"
                  value={item.id}
                  checked={reason === item.id}
                  onChange={() => setReason(item.id)}
                  className="accent-[#0A13E6]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </fieldset>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] text-red-700">{error}</p>}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-10 rounded-full border border-black/15 bg-white px-4 text-[12px] font-bold text-black/70 hover:bg-black/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-full bg-red-600 px-5 text-[12px] font-black text-white hover:bg-red-700 disabled:opacity-50"
            >
              {busy ? 'Submitting…' : 'Submit report'}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  )
}
