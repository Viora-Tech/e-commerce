'use client'

import { FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import MarketsSection from '@/components/markets/markets-section'
import PickedField from '@/components/pickers/picked-field'
import type { PickItem } from '@/components/pickers/resource-pick-types'
import { catalogsContent } from '@/data/catalogs'
import { useCopy } from '@/hooks/use-copy'
import { type CatalogFormState, draftOf, withPicked, withTyped } from './catalog-form-state'
import CatalogOverrideBoxes from './catalog-override-boxes'
import { catalogTab } from './catalog-pick-sources'

type CatalogPricesCardProps = {
  form: Pick<CatalogFormState, 'percent' | 'direction' | 'includeCompareAt' | 'prices'>
  /** The currencies fixed prices are typed in: the picked markets', the rupee aside. */
  currencies: string[]
  /** A rupee market uses the catalog: no percent, its prices stay the products' own. */
  rupeeLocked: boolean
  disabled: boolean
  onChange: (patch: Partial<CatalogFormState>) => void
}

type PriceRowProps = { label: string; htmlFor?: string; children: ReactNode }

/**
 * The catalog's pricing, as Shopify's card: the overall adjustment (a percent, up or down) and
 * price overrides per variant, with a box for each currency the catalog's markets sell in. An
 * empty box keeps that market's converted price.
 */
export default function CatalogPricesCard({
  form,
  currencies,
  rupeeLocked,
  disabled,
  onChange,
}: CatalogPricesCardProps) {
  // Hooks
  const { form: copy } = useCopy(catalogsContent)

  // Event handlers
  const handlePicked = (ids: string[]) =>
    onChange({ prices: withPicked(form.prices, ids, currencies) })
  const handleAmount = (item: PickItem, currency: string, amount: string) =>
    onChange({ prices: withTyped(form.prices, item, currency, 'amount', amount) })

  // Render logic
  const [first = ''] = currencies
  const several = currencies.length > 1
  const inUse = form.prices.filter((p) => currencies.includes(p.currency))
  const kept = form.prices.filter((p) => !currencies.includes(p.currency))
  const keptIn = [...new Set(kept.map((p) => p.currency))].join(', ')

  return (
    <MarketsSection title={copy.pricing} className="p-3">
      <div className="divide-y divide-border rounded-lg border border-border">
        {rupeeLocked ? (
          <PriceRow label={copy.adjustLabel}>
            <p className="pt-1.5 text-caption text-muted-foreground">{copy.rupeeOnly}</p>
          </PriceRow>
        ) : (
          <PriceRow label={copy.adjustLabel} htmlFor="catalog-percent">
            <div className="flex flex-wrap gap-2">
              <div className="relative w-28">
                <Input
                  id="catalog-percent"
                  inputMode="decimal"
                  className="pr-7"
                  value={form.percent}
                  disabled={disabled}
                  onChange={(e) => onChange({ percent: e.target.value })}
                />
                <span className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-body text-muted-foreground">
                  %
                </span>
              </div>
              <Select
                value={form.direction}
                disabled={disabled}
                onValueChange={(v) =>
                  v !== null && onChange({ direction: v === 'down' ? 'down' : 'up' })
                }
              >
                <SelectTrigger aria-label={copy.adjustLabel} className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="up">{copy.direction.up}</SelectItem>
                  <SelectItem value="down">{copy.direction.down}</SelectItem>
                </SelectContent>
              </Select>
              {/* Shopify's switch beside the adjustment: compare-at prices move with it. */}
              <label
                htmlFor="catalog-compare-at"
                className="inline-flex h-9 items-center gap-2 text-body text-ink-strong"
              >
                <Switch
                  id="catalog-compare-at"
                  checked={form.includeCompareAt}
                  disabled={disabled}
                  onCheckedChange={(on) => onChange({ includeCompareAt: on })}
                />
                {copy.includeCompareAt}
              </label>
            </div>
          </PriceRow>
        )}
        {rupeeLocked && currencies.length === 0 && kept.length === 0 ? null : (
          <PriceRow label={copy.overrides}>
            {currencies.length > 0 ? (
              <>
                <p className="pt-1.5 text-caption text-muted-foreground">
                  {copy.fixedHelp(currencies.join(', '))}
                </p>
                <PickedField
                  kind="variants"
                  ids={[...new Set(inUse.map((p) => p.variantId))]}
                  tabs={[catalogTab('variants', copy)]}
                  title={copy.pickVariants}
                  search={copy.searchVariants}
                  labels={copy}
                  loadPicked={async (_, ids) =>
                    ids.flatMap(
                      (id) =>
                        form.prices.find((p) => p.variantId === id && p.item.title)?.item ?? [],
                    )
                  }
                  onChange={(next) => handlePicked(next.ids)}
                  rowExtra={
                    several
                      ? undefined
                      : (item) => (
                          <Input
                            inputMode="decimal"
                            aria-label={copy.amount(first)}
                            placeholder={first}
                            value={draftOf(form.prices, item.id, first)?.amount ?? ''}
                            disabled={disabled}
                            onChange={(e) => handleAmount(item, first, e.target.value)}
                          />
                        )
                  }
                  rowBelow={
                    several
                      ? (item) => (
                          <CatalogOverrideBoxes
                            variantId={item.id}
                            title={item.title}
                            currencies={currencies}
                            prices={form.prices}
                            disabled={disabled}
                            onAmount={(currency, amount) => handleAmount(item, currency, amount)}
                          />
                        )
                      : undefined
                  }
                />
              </>
            ) : (
              <p className="pt-1.5 text-caption text-muted-foreground">{copy.fixedNeedsMarket}</p>
            )}
            {kept.length > 0 ? (
              <p className="text-caption text-muted-foreground">
                {copy.keptPrices(kept.length, keptIn)}
              </p>
            ) : null}
          </PriceRow>
        )}
      </div>
    </MarketsSection>
  )
}

/** One Shopify-style row: the label on the left, its control on the right. */
function PriceRow({ label, htmlFor, children }: PriceRowProps) {
  return (
    <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start">
      <FieldLabel htmlFor={htmlFor} className="w-40 shrink-0 pt-1.5 text-body leading-5">
        {label}
      </FieldLabel>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
    </div>
  )
}
