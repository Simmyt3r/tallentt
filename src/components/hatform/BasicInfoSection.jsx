// Path: src/components/hatform/BasicInfoSection.jsx
import { memo, useId } from 'react'
import { HAT_DESCRIPTION_MAX, HAT_NAME_MAX, OTHER_CATEGORY } from '../../lib/hatForm'
import { CharCount, Field, Section, inputClass } from './formParts'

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

function BasicInfoSection({
  copy,
  hatRole,
  handle,
  roleLocked,
  hatName,
  category,
  customCategory,
  description,
  requirements,
  categories,
  errors,
  onChange,
}) {
  return (
    <Section id="hat-section-basic" title="Basic information">
      <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold">
        <span className={`inline-flex items-center rounded-full border-[1.5px] border-black px-2.5 py-0.5 text-[12px] font-bold text-white ${hatRole === 'client' ? 'bg-black' : 'bg-[#0A13E6]'}`}>
          {copy.listingLabel}
        </span>
        <span className="text-black/60 font-medium">
          {roleLocked ? `${copy.accountLabel} Hat` : `${copy.accountLabel} mode`} {handle ? `· ${handle}` : ''}
        </span>
      </p>

      <Field
        id="hat-name"
        label="Name of Hat"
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
            placeholder={copy.namePlaceholder}
            onChange={(e) => onChange('hatName', e.target.value)}
          />
        )}
      </Field>

      <CategoryField
        category={category}
        customCategory={customCategory}
        categories={categories}
        error={errors.category || errors.categoryCustom}
        onChange={onChange}
      />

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

      <Field
        id="hat-requirements"
        label={copy.requirementsLabel}
        hint={copy.requirementsHint}
        error={errors.requirements}
        right={<CharCount value={requirements || ''} max={3000} alwaysShow />}
      >
        {(a11y) => (
          <textarea
            {...a11y}
            rows={5}
            maxLength={3000}
            className={`${inputClass(errors.requirements)} min-h-[125px] resize-y`}
            value={requirements || ''}
            placeholder={copy.requirementsPlaceholder}
            onChange={(event) => onChange('requirements', event.target.value)}
          />
        )}
      </Field>
    </Section>
  )
}

export default memo(BasicInfoSection)
