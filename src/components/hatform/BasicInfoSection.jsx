// Path: src/components/hatform/BasicInfoSection.jsx
import { memo } from 'react'
import { COUNTRIES, HAT_DESCRIPTION_MAX } from '../../lib/hatForm'
import { getPrimaryIdentity, getUsernameLabel } from '../../lib/profile.js'
import { CharCount, Field, Section, inputClass } from './formParts'

function formatOriginCountry(countryName) {
  const clean = String(countryName || '').trim()
  if (!clean) return 'Not set'
  const match = COUNTRIES.find((c) => c.name.toLowerCase() === clean.toLowerCase())
  return match ? `${match.flag} ${match.name}` : clean
}

function BasicInfoSection({
  user,
  copy,
  description,
  errors,
  onChange,
}) {
  const realName = String(user?.fullName || user?.full_name || '').trim() || getPrimaryIdentity(user) || 'Not set'
  const username = getUsernameLabel(user) || 'Not set'
  const countryOfOrigin = formatOriginCountry(user?.country)

  return (
    <Section id="hat-section-basic" title="Basic information">
      <dl
        id="hat-subscriber-identity"
        aria-label="Subscriber details"
        className="grid gap-3 rounded-[14px] border border-black/10 bg-[#F7F3EB]/75 p-3.5 sm:grid-cols-3"
      >
        <div className="min-w-0">
          <dt className="text-[11px] font-bold uppercase tracking-wide text-black/50">Real name</dt>
          <dd id="hat-owner-realname" className="mt-0.5 truncate text-[13.5px] font-bold text-black">
            {realName}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] font-bold uppercase tracking-wide text-black/50">Username</dt>
          <dd id="hat-owner-username" className="mt-0.5 truncate text-[13.5px] font-bold text-[#0A13E6]">
            {username}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-[11px] font-bold uppercase tracking-wide text-black/50">Country of origin</dt>
          <dd id="hat-owner-country" className="mt-0.5 truncate text-[13.5px] font-bold text-black">
            {countryOfOrigin}
          </dd>
        </div>
      </dl>

      <Field
        id="hat-description"
        label="Tagline"
        error={errors.description}
        right={<CharCount value={description} max={HAT_DESCRIPTION_MAX} alwaysShow />}
      >
        {(a11y) => (
          <textarea
            {...a11y}
            rows={2}
            maxLength={HAT_DESCRIPTION_MAX}
            className={`${inputClass(errors.description)} resize-none`}
            value={description}
            placeholder={copy.descriptionPlaceholder}
            onChange={(e) => onChange('description', e.target.value)}
          />
        )}
      </Field>
    </Section>
  )
}

export default memo(BasicInfoSection)
