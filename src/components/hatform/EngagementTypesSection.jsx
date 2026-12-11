// Path: src/components/hatform/EngagementTypesSection.jsx
import { memo, useEffect, useId, useRef, useState } from 'react'
import {
  CARD_STATUSES,
  ENGAGEMENT_FIELD_MAX,
  ENGAGEMENT_NICHE_MAX,
  ENGAGEMENT_TYPES,
  getEngagementSpec,
} from '../../../shared/engagementTypes.js'
import {
  COUNTRIES,
  HAT_NAME_MAX,
  HAT_TYPES,
  HIRING_DURATIONS,
  OTHER_CATEGORY,
} from '../../lib/hatForm'
import { CharCount, Field, SelectBox, Section, inputClass } from './formParts'

function CategoryField({ category, customCategory, categories, error, onChange }) {
  const listId = useId()
  const value = category === OTHER_CATEGORY ? customCategory : category

  function update(next) {
    const clean = next.trim()
    const exact = categories.find((item) => item.name.toLowerCase() === clean.toLowerCase())
    if (exact) {
      onChange('category', exact.name)
      onChange('customCategory', '')
      return
    }
    onChange('category', OTHER_CATEGORY)
    onChange('customCategory', next)
  }

  return (
    <Field id="hat-category" label="Category" error={error}>
      {(a11y) => (
        <>
          <input
            {...a11y}
            type="text"
            list={listId}
            className={inputClass(error)}
            value={value}
            maxLength={60}
            placeholder="Choose or type a category"
            autoComplete="off"
            onChange={(e) => update(e.target.value)}
          />
          <datalist id={listId}>
            {categories.map((item) => (
              <option key={item.name} value={item.name} />
            ))}
          </datalist>
        </>
      )}
    </Field>
  )
}

function EngagementTypesSection({
  copy,
  hatName,
  category,
  customCategory,
  categories = [],
  countryName,
  city,
  engagementStatus,
  engagementType,
  engagementNiche,
  engagementFields,
  hatType,
  hiringDuration,
  roleLocked = false,
  editing = false,
  errors = {},
  onStatusChange,
  onTypeChange,
  onNicheChange,
  onFieldChange,
  onChange,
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
    <Section id="hat-section-engagement" title="Engagement">
      <div className="space-y-4">
        <Field
          id="hat-name"
          label="Name of hat"
          error={errors.hatName}
          right={<CharCount value={hatName} max={HAT_NAME_MAX} />}
        >
          {(a11y) => (
            <input
              {...a11y}
              type="text"
              className={inputClass(errors.hatName)}
              value={hatName}
              maxLength={HAT_NAME_MAX + 20}
              placeholder={copy?.namePlaceholder || 'e.g. Weekend Wedding Package'}
              onChange={(e) => onChange('hatName', e.target.value)}
            />
          )}
        </Field>

        <Field
          id="hat-engagement-status"
          label="Hat type"
          hint={
            roleLocked
              ? editing
                ? `Synced with this ${spec.status} Hat.`
                : `Synced with your ${spec.status} account.`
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

        <div className="space-y-1.5">
          <p className="text-[13px] font-semibold text-black/85">Location</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="hat-country" label="Country">
              {(a11y) => (
                <SelectBox {...a11y} value={countryName} onChange={(e) => onChange('countryName', e.target.value)}>
                  {COUNTRIES.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.flag} {c.name}
                    </option>
                  ))}
                </SelectBox>
              )}
            </Field>
            <Field id="hat-city" label="City or area" error={errors.city}>
              {(a11y) => (
                <input
                  {...a11y}
                  type="text"
                  className={inputClass(errors.city)}
                  value={city}
                  placeholder="e.g. Wuse 2, Abuja"
                  autoComplete="address-level2"
                  onChange={(e) => onChange('city', e.target.value)}
                />
              )}
            </Field>
          </div>
        </div>

        <Field id="hat-engagement-type" label="Niche">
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
        className={`space-y-4 border-t border-black/10 pt-4 transition-all ${
          highlighted ? 'rounded-[14px] p-3 bg-[#0A13E6]/[0.07]' : ''
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <label htmlFor="hat-engagement-niche" id="hat-engagement-niche-heading" className="text-[13px] font-semibold text-black/85">
              Niche description
            </label>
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
            placeholder={spec.nicheHeading}
            autoComplete="off"
            onChange={(e) => onNicheChange(e.target.value)}
          />
          {errors.engagementNiche && (
            <p id="hat-engagement-niche-error" className="text-[12px] text-red-600 font-semibold mt-1.5">
              {errors.engagementNiche}
            </p>
          )}
        </div>

        {spec.fields.length > 0 && (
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
        )}
      </div>

      <CategoryField
        category={category}
        customCategory={customCategory}
        categories={categories}
        error={errors.category || errors.categoryCustom}
        onChange={onChange}
      />

      <Field id="hat-type" label="Engagement type" error={errors.hatType}>
        {(a11y) => (
          <SelectBox
            {...a11y}
            error={errors.hatType}
            value={hatType}
            onChange={(e) => onChange('hatType', e.target.value)}
          >
            {HAT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </SelectBox>
        )}
      </Field>

      {spec.status === 'Client' && hatType !== 'One-Off' && (
        <Field id="hat-hiring-duration" label="Hiring duration" error={errors.hiringDuration}>
          {(a11y) => (
            <SelectBox
              {...a11y}
              error={errors.hiringDuration}
              value={hiringDuration}
              onChange={(e) => onChange('hiringDuration', e.target.value)}
            >
              <option value="">Choose duration…</option>
              {HIRING_DURATIONS.map((duration) => (
                <option key={duration} value={duration}>
                  {duration}
                </option>
              ))}
            </SelectBox>
          )}
        </Field>
      )}
    </Section>
  )
}

export default memo(EngagementTypesSection)
