// Path: src/components/hatform/EngagementTypesSection.jsx
import { memo, useEffect, useRef, useState } from 'react'
import {
  CARD_STATUSES,
  ENGAGEMENT_FIELD_MAX,
  ENGAGEMENT_NICHE_MAX,
  ENGAGEMENT_TYPES,
  getEngagementSpec,
} from '../../../shared/engagementTypes.js'
import { CharCount, Field, SelectBox, Section, inputClass } from './formParts'

function EngagementTypesSection({
  engagementStatus,
  engagementType,
  engagementNiche,
  engagementFields,
  roleLocked = false,
  editing = false,
  errors = {},
  onStatusChange,
  onTypeChange,
  onNicheChange,
  onFieldChange,
}) {
  const spec = getEngagementSpec(engagementStatus, engagementType)
  const [highlighted, setHighlighted] = useState(false)
  const highlightTimer = useRef(null)

  useEffect(() => () => clearTimeout(highlightTimer.current), [])

  function triggerHighlight() {
    clearTimeout(highlightTimer.current)
    setHighlighted(true)
    highlightTimer.current = setTimeout(() => setHighlighted(false), 1200)
  }

  return (
    <Section id="hat-section-engagement" title="2 Engagement Types">
      <div className="space-y-4">
        <Field
          id="hat-engagement-status"
          label="Card Status / Type"
          hint={
            roleLocked
              ? editing
                ? `Synced with this ${spec.status} Hat.`
                : `Synced with your ${spec.status} mode.`
              : undefined
          }
        >
          {(a11y) => (
            <SelectBox
              {...a11y}
              value={spec.status}
              disabled={roleLocked}
              onChange={(e) => onStatusChange(e.target.value)}
            >
              {CARD_STATUSES.map((status) => (
                <option key={status.value} value={status.value}>
                  {status.label} — {status.meaning}
                </option>
              ))}
            </SelectBox>
          )}
        </Field>

        <Field id="hat-engagement-type" label="Engagement Type">
          {(a11y) => (
            <SelectBox
              {...a11y}
              value={spec.type}
              onChange={(e) => {
                const nextType = e.target.value
                if (nextType === spec.type) {
                  triggerHighlight()
                  return
                }
                onTypeChange(nextType)
              }}
            >
              {ENGAGEMENT_TYPES.map((typeName) => (
                <option key={typeName} value={typeName}>
                  {typeName}
                </option>
              ))}
            </SelectBox>
          )}
        </Field>

        <div
          id="hat-engagement-instruction"
          className="rounded-[14px] bg-[#F7F3EB] px-3.5 py-2.5 text-[13px] font-medium leading-relaxed text-black/80 space-y-1"
        >
          <p>{spec.instructiveText}</p>
          {spec.peerOnly && spec.peerNote && (
            <p className="text-[12px] font-bold text-[#0A13E6]">{spec.peerNote}</p>
          )}
        </div>
      </div>

      <div
        id="hat-engagement-fields-panel"
        data-highlighted={highlighted ? 'true' : 'false'}
        className={`space-y-4 border-t-[1.5px] border-black/15 pt-4 transition-all ${
          highlighted ? 'rounded-[14px] p-3 ring-2 ring-[#0A13E6] bg-[#0A13E6]/[0.03]' : ''
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <h3 id="hat-engagement-niche-heading" className="text-[15px] font-bold tracking-tight text-black">
              <label htmlFor="hat-engagement-niche">{spec.nicheHeading}</label>
            </h3>
            <CharCount value={engagementNiche || ''} max={ENGAGEMENT_NICHE_MAX} />
          </div>
          <input
            id="hat-engagement-niche"
            type="text"
            aria-invalid={errors.engagementNiche ? true : undefined}
            aria-describedby={errors.engagementNiche ? 'hat-engagement-niche-error' : undefined}
            className={inputClass(errors.engagementNiche)}
            value={engagementNiche || ''}
            maxLength={ENGAGEMENT_NICHE_MAX}
            placeholder={spec.nichePlaceholder}
            autoComplete="off"
            onChange={(e) => onNicheChange(e.target.value)}
          />
          {errors.engagementNiche && (
            <p id="hat-engagement-niche-error" className="text-[12px] text-red-600 font-semibold mt-1.5">
              {errors.engagementNiche}
            </p>
          )}
        </div>

        <div className="grid gap-4 sm:grid-cols-2" data-engagement-fields>
          {spec.fields.map((item) => {
            const val = engagementFields?.[item.key] || ''
            const err = errors[`engagement_${item.key}`]
            return (
              <div key={`${spec.status}-${spec.type}-${item.key}`} className={item.multiline ? 'sm:col-span-2 min-w-0' : 'min-w-0'}>
                <Field id={`hat-engagement-field-${item.key}`} label={item.label} error={err}>
                  {(a11y) =>
                    item.multiline ? (
                      <textarea
                        {...a11y}
                        rows={2}
                        maxLength={ENGAGEMENT_FIELD_MAX}
                        className={`${inputClass(err)} min-h-[84px] resize-y`}
                        value={val}
                        placeholder={item.placeholder}
                        onChange={(e) => onFieldChange(item.key, e.target.value)}
                      />
                    ) : (
                      <input
                        {...a11y}
                        type="text"
                        maxLength={ENGAGEMENT_FIELD_MAX}
                        className={inputClass(err)}
                        value={val}
                        placeholder={item.placeholder}
                        autoComplete="off"
                        onChange={(e) => onFieldChange(item.key, e.target.value)}
                      />
                    )
                  }
                </Field>
              </div>
            )
          })}
        </div>

        <div
          id="hat-engagement-chombutar-stage"
          className="rounded-[14px] border border-black/10 bg-[#F7F3EB]/70 px-3.5 py-3 text-[12px] text-black/75 space-y-1.5"
        >
          <p className="font-bold text-black/90">
            When Chombutar comes in: <span className="font-medium">{spec.chombutarStage.whenComesIn}</span>
          </p>
          <ul className="list-disc pl-4 space-y-0.5 text-black/75">
            {spec.chombutarStage.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
          <p className="font-semibold text-[#0A13E6]">{spec.chombutarStage.addedBenefit}</p>
        </div>
      </div>
    </Section>
  )
}

export default memo(EngagementTypesSection)
