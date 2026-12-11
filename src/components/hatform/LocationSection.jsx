// Path: src/components/hatform/LocationSection.jsx
import { memo } from 'react'
import { DELIVERY_OPTIONS } from '../../lib/hatForm'
import { RadioCards, Section } from './formParts'

function LocationSection({ deliveryMode, errors, onChange }) {
  return (
    <Section id="hat-section-location" title="Delivery mode">
      <RadioCards
        name="hat-delivery"
        idPrefix="hat-delivery"
        legend="How will this work?"
        value={deliveryMode}
        onChange={(v) => onChange('deliveryMode', v)}
        options={DELIVERY_OPTIONS}
        error={errors.deliveryMode}
        describedBy={errors.deliveryMode ? 'hat-delivery-error' : undefined}
      />
      {errors.deliveryMode && (
        <p id="hat-delivery-error" className="text-[12px] text-red-600 font-semibold -mt-2">
          {errors.deliveryMode}
        </p>
      )}
    </Section>
  )
}

export default memo(LocationSection)
