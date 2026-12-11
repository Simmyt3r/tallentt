// Path: src/components/hatform/PricingSection.jsx
import { memo } from 'react'
import {
  CUSTOM_UNIT_MAX,
  PRICE_MODES,
  allowedRateUnitsForMode,
  pricingSyncForNiche,
  syncRateUnitForMode,
} from '../../lib/hatForm'
import { Field, MoneyInput, RadioCards, SelectBox, Section, inputClass } from './formParts'

function PricingSection({
  copy,
  symbol,
  engagementType,
  hatType,
  priceMode,
  amount,
  priceMin,
  priceMax,
  rateUnit,
  rateUnitCustom,
  errors,
  onChange,
}) {
  const { type: syncedNiche, priceActive, priceTypeActive } = pricingSyncForNiche(engagementType)
  const priceOptions = PRICE_MODES.map(({ value, label }) => ({ value, label }))
  const effectivePriceMode = priceTypeActive && priceMode === 'range' ? 'range' : 'fixed'
  const allowedUnits = allowedRateUnitsForMode(hatType)
  const activeUnit = syncRateUnitForMode(hatType, rateUnit)

  const description = !priceActive
    ? `Pricing is inactive for ${syncedNiche} — no upfront fee applies.`
    : !priceTypeActive
      ? `${copy.priceQuestion} Fixed price only for ${syncedNiche}.`
      : copy.priceQuestion

  return (
    <Section id="hat-section-pricing" title="Pricing" description={description}>
      <fieldset
        disabled={!priceActive}
        aria-disabled={!priceActive || undefined}
        className={`space-y-4 transition-opacity ${priceActive ? '' : 'opacity-45 pointer-events-none select-none'}`}
      >
        <RadioCards
          name="hat-price-mode"
          idPrefix="hat-price-mode"
          legend="Price type"
          value={effectivePriceMode}
          onChange={(v) => onChange('priceMode', v)}
          options={priceOptions}
          columns={2}
          disabled={!priceActive || !priceTypeActive}
        />

        {effectivePriceMode === 'range' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="hat-price-min" label={`From (${copy.minLabel})`} error={priceActive ? errors.priceMin : undefined}>
              {(a11y) => (
                <MoneyInput
                  id={a11y.id}
                  value={priceMin}
                  onChange={(v) => onChange('priceMin', v)}
                  symbol={symbol}
                  error={priceActive ? errors.priceMin : undefined}
                  describedBy={a11y['aria-describedby']}
                  placeholder="25,000"
                />
              )}
            </Field>
            <Field id="hat-price-max" label={`To (${copy.maxLabel})`} error={priceActive ? errors.priceMax : undefined}>
              {(a11y) => (
                <MoneyInput
                  id={a11y.id}
                  value={priceMax}
                  onChange={(v) => onChange('priceMax', v)}
                  symbol={symbol}
                  error={priceActive ? errors.priceMax : undefined}
                  describedBy={a11y['aria-describedby']}
                  placeholder="50,000"
                />
              )}
            </Field>
          </div>
        ) : (
          <Field id="hat-amount" label={copy.fixedLabel} error={priceActive ? errors.amount : undefined}>
            {(a11y) => (
              <MoneyInput
                id={a11y.id}
                value={amount}
                onChange={(v) => onChange('amount', v)}
                symbol={symbol}
                error={priceActive ? errors.amount : undefined}
                describedBy={a11y['aria-describedby']}
                placeholder="25,000"
              />
            )}
          </Field>
        )}

        {effectivePriceMode === 'range' && copy.rangeNote && (
          <p className="-mt-1 text-[12px] font-medium text-black/60">{copy.rangeNote}</p>
        )}

        <Field id="hat-rate-unit" label={copy.rateUnitLabel || 'Pay unit'}>
          {(a11y) => (
            <SelectBox {...a11y} value={activeUnit} onChange={(e) => onChange('rateUnit', e.target.value)}>
              {allowedUnits.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </SelectBox>
          )}
        </Field>

        {activeUnit === 'custom' && (
          <Field id="hat-rate-unit-custom" label={copy.customUnitLabel || 'Custom unit'} error={priceActive ? errors.rateUnitCustom : undefined}>
            {(a11y) => (
              <input
                {...a11y}
                type="text"
                className={inputClass(priceActive ? errors.rateUnitCustom : undefined)}
                value={rateUnitCustom}
                maxLength={CUSTOM_UNIT_MAX + 10}
                placeholder="e.g. per event"
                onChange={(e) => onChange('rateUnitCustom', e.target.value)}
              />
            )}
          </Field>
        )}
      </fieldset>
    </Section>
  )
}

export default memo(PricingSection)
