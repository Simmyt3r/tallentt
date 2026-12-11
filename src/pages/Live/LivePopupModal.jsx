// Path: src/pages/Live/LivePopupModal.jsx
import { useEffect } from 'react'
import { X } from 'lucide-react'

export default function LivePopupModal({
  title,
  subtitle = '',
  onClose,
  maxWidth = 'max-w-[960px]',
  children,
}) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose?.()
      }
    }
    document.documentElement.classList.add('modal-open')
    document.body.classList.add('modal-open')
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.documentElement.classList.remove('modal-open')
      document.body.classList.remove('modal-open')
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-5 overflow-y-auto"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className={`relative flex w-full ${maxWidth} max-h-[94dvh] sm:max-h-[90dvh] flex-col overflow-hidden rounded-t-[24px] sm:rounded-[24px] border-[1.5px] border-black bg-[#F7F3EB] text-black shadow-2xl`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-black/10 bg-[#F7F3EB] px-4 py-3 sm:px-6 shrink-0">
          <div className="min-w-0">
            <h2 className="truncate text-[17px] sm:text-[19px] font-black tracking-tight text-[#111837]">{title}</h2>
            {subtitle && <p className="truncate text-[11.5px] text-black/60">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={`Close ${title}`}
            title="Close"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-black/15 bg-white text-black hover:border-black hover:bg-black hover:text-white transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A13E6]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {children}
        </div>
      </div>
    </div>
  )
}
