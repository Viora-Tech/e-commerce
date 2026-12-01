'use client'

import { COUNTRY_CODES } from '@commerce/core/markets'
import {
  Combobox,
  ComboboxCollection,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
} from '@commerce/ui/shadcn/combobox'
import { useCountryName } from '@/components/drafts/draft-country-name'
import CountryFlag from '@/components/markets/country-flag'
import { draftAbroadContent } from '@/data/draft-abroad'
import { useCopy } from '@/hooks/use-copy'

type DraftCountryFieldProps = {
  id: string
  /** ISO 3166-1 alpha-2 (`IN`). */
  value: string
  /** The countries the store's markets sell to: listed first. */
  sold: readonly string[]
  onChange: (code: string) => void
}

type Country = { code: string; name: string }

type CountryGroup = { value: string; items: Country[] }

const byName = (a: Country, b: Country) => a.name.localeCompare(b.name)

/**
 * The draft address's Country/region, searchable: the countries the store's markets sell to
 * first, then every other country (a draft can name one, and then says no market sells there).
 */
export default function DraftCountryField({ id, value, sold, onChange }: DraftCountryFieldProps) {
  // Hooks
  const { address: copy } = useCopy(draftAbroadContent)
  const nameOf = useCountryName()

  // Render logic
  const soldSet = new Set(sold)
  const all = COUNTRY_CODES.map((code) => ({ code, name: nameOf(code) }))
  const groups: CountryGroup[] = [
    { value: copy.soldIn, items: all.filter((c) => soldSet.has(c.code)).sort(byName) },
    { value: copy.otherCountries, items: all.filter((c) => !soldSet.has(c.code)).sort(byName) },
  ].filter((g) => g.items.length > 0)
  const selected = all.find((c) => c.code === value) ?? { code: value, name: nameOf(value) }

  return (
    <Combobox
      items={groups}
      value={selected}
      onValueChange={(next: Country | null) => next && onChange(next.code)}
      itemToStringLabel={(item: Country) => item.name}
      itemToStringValue={(item: Country) => item.code}
      isItemEqualToValue={(a: Country, b: Country) => a.code === b.code}
    >
      <ComboboxInput id={id} placeholder={copy.countrySearch} className="w-full" />
      <ComboboxContent>
        <ComboboxEmpty>{copy.countryNone}</ComboboxEmpty>
        <ComboboxList>
          {(group: CountryGroup) => (
            <ComboboxGroup key={group.value} items={group.items}>
              <ComboboxLabel>{group.value}</ComboboxLabel>
              <ComboboxCollection>
                {(item: Country) => (
                  <ComboboxItem key={item.code} value={item}>
                    <CountryFlag code={item.code} />
                    {item.name}
                  </ComboboxItem>
                )}
              </ComboboxCollection>
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  )
}
