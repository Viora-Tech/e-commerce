'use client'

import { postalCodeRequired, regionList, regionRequired } from '@commerce/core/checkout-address'
import PhoneInput, { type PhoneInputProps } from '@commerce/ui/phone-input'
import { Field, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import type { DraftAddressForm } from '@/components/drafts/draft-address-state'
import { draftAbroadContent } from '@/data/draft-abroad'
import { draftEditorContent } from '@/data/drafts'
import { useCopy } from '@/hooks/use-copy'

type DraftAbroadFieldsProps = {
  /** Keeps the field ids apart when the shipping and billing fields share the page. */
  idPrefix: string
  address: DraftAddressForm
  onChange: (address: DraftAddressForm) => void
}

/**
 * City, region, postcode and phone of an address outside India, as checkout asks for them: the
 * region is a list where the country's regions are known (US states, Canadian provinces,
 * Australian states; stored as their code) and free text elsewhere; the postcode is optional
 * where the country mostly has none; the phone carries its country code.
 */
export default function DraftAbroadFields({ idPrefix, address, onChange }: DraftAbroadFieldsProps) {
  // Hooks
  const copy = useCopy(draftEditorContent)
  const { address: abroad } = useCopy(draftAbroadContent)

  // Helpers
  const set = (key: keyof DraftAddressForm) => (value: string) =>
    onChange({ ...address, [key]: value })
  const id = (key: string) => `${idPrefix}-${key}`

  // Render logic
  const country = address.countryCode
  const regions = regionList(country)
  const regionItems = regions?.map(([value, label]) => ({ value, label })) ?? []
  const regionLabel = regionRequired(country) ? abroad.region : abroad.regionOptional
  const postcodeLabel = postalCodeRequired(country) ? abroad.postcode : abroad.postcodeOptional

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={id('city')}>{copy.address.city}</FieldLabel>
          <Input
            id={id('city')}
            value={address.city}
            onChange={(e) => set('city')(e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={id('state')}>{regionLabel}</FieldLabel>
          {regions ? (
            <Select
              items={regionItems}
              value={address.stateCode}
              onValueChange={(code) => code && set('stateCode')(String(code))}
            >
              <SelectTrigger id={id('state')} className="w-full">
                <SelectValue placeholder={abroad.regionPlaceholder} />
              </SelectTrigger>
              <SelectContent>
                {regionItems.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              id={id('state')}
              value={address.stateCode}
              maxLength={80}
              onChange={(e) => set('stateCode')(e.target.value)}
            />
          )}
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor={id('pincode')}>{postcodeLabel}</FieldLabel>
        <Input
          id={id('pincode')}
          autoComplete="postal-code"
          maxLength={12}
          value={address.pincode}
          onChange={(e) => set('pincode')(e.target.value.toUpperCase())}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor={id('phone')}>{abroad.phone}</FieldLabel>
        <PhoneInput
          id={id('phone')}
          value={address.phone}
          defaultCountry={country as PhoneInputProps['defaultCountry']}
          onChange={set('phone')}
          autoComplete="tel"
        />
      </Field>
    </>
  )
}
