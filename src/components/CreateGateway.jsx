import { useEffect } from 'react'
import { LayoutGrid, MessageSquareHeart, Store, X } from 'lucide-react'

/**
 * Determine how the universal '+' creation control behaves based on the active route.
 * Inside any of the three interfaces it opens that interface's composer directly;
 * on Home/Explore/other routes it opens the 3-choice creation gateway.
 */
export function resolveCreateAction(pathname = '') {
  const path = String(pathname || '')
  if (path.startsWith('/showroom')) return 'showroom'
  if (path.startsWith('/bento')) return 'bentofield'
  if (path.startsWith('/vibes')) return 'vibes'
  return 'gateway'
}

export default function CreateGateway({ open, onClose, onSelectShowroom, onSelectBentofield, onSelectVibes }) {
  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const choices = [
    {
      id: 'showroom',
      title: 'Showroom Card',
      description: 'Upload a photo or video showcase to Showroom.',
      icon: Store,
      iconBg: 'bg-[#0A13E6] text-white',
      onClick: onSelectShowroom,
    },
    {
      id: 'bentofield',
      title: 'Bentofield Card',
      description: 'Create a commercial card for bookings and marketing.',
      icon: LayoutGrid,
      iconBg: 'bg-black text-white',
      onClick: onSelectBentofield,
    },
    {
      id: 'vibes',
      title: 'Hits & Vibes',
      description: 'Say something directly in Hits & Vibes.',
      icon: MessageSquareHeart,
      iconBg: 'bg-[#1D2B8F] text-white',
      onClick: onSelectVibes,
    },
  ]

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-gateway-title"
      className="fixed inset-0 z-[75] flex items-end justify-center bg-black/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[440px] rounded-t-3xl border-t-[1.5px] border-black bg-[#F7F3EB] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl sm:border-[1.5px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 id="create-gateway-title" className="text-[18px] font-black tracking-tight text-black">
              Create
            </h2>
            <p className="text-[12.5px] text-black/60">
              Choose where to publish.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close create options"
            className="grid h-10 w-10 place-items-center rounded-full border border-black/15 bg-white text-black/70 hover:bg-black/5"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2.5">
          {choices.map(({ id, title, description, icon: Icon, iconBg, onClick }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                onClose?.()
                onClick?.()
              }}
              className="flex w-full min-h-[68px] items-center gap-3.5 rounded-2xl border-[1.5px] border-black/15 bg-white px-4 py-3 text-left transition hover:border-[#0A13E6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0A13E6]"
            >
              <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${iconBg}`}>
                <Icon size={20} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-black text-black">{title}</span>
                <span className="block text-[12px] text-black/60">{description}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
