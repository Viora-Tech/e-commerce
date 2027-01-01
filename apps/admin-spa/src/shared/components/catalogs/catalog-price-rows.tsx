'use client'

import { ChevronDown, ChevronUpIcon } from '@commerce/ui/icons'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Input } from '@commerce/ui/shadcn/input'
import { Fragment } from 'react'
import StatusChip from '@/components/layout/status-chip'
import ProductThumb from '@/components/products/product-thumb'
import { catalogsContent } from '@/data/catalogs'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import { draftOf, type FixedPriceDraft, type PriceField } from './catalog-form-state'

type ProductRow = Awaited<ReturnType<typeof api.catalogs.productPrices>>['rows'][number]
type VariantRow = ProductRow['variants'][number]

type CatalogPriceRowsProps = {
  row: ProductRow
  /** The All tab marks each product Included or Excluded. */
  showMembership: boolean
  selected: boolean
  expanded: boolean
  /** Prices are typed on the rows (a market currency, product included); else shown. */
  editable: boolean
  /** The catalog adjustment in basis points (null while not a number). */
  adjustmentBp: number | null
  includeCompareAt: boolean
  /** A price and a compare-at cell for each; none shows one pair in rupees. */
  currencies: string[]
  prices: FixedPriceDraft[]
  disabled: boolean
  selectDisabled: boolean
  onSelect: (on: boolean) => void
  onToggle: () => void
  onPrice: (
    variantId: string,
    label: string,
    currency: string,
    field: PriceField,
    value: string,
  ) => void
}

/** "Red / M" for a variant row; nothing for a product's only one. */
const variantName = (v: VariantRow, count: number): string | null =>
  count > 1 && v.title && v.title !== 'Default' ? v.title : null

const CELL = 'px-3 py-2'

/**
 * One product in the catalog's table, as Shopify's: a tick box, the picture, the title with
 * "5 variants" (opens its variant rows), the store price, and the catalog's price and
 * compare-at price, typed on the row of a product with one variant or on each variant's row.
 */
export default function CatalogPriceRows({
  row,
  showMembership,
  selected,
  expanded,
  editable,
  adjustmentBp,
  includeCompareAt,
  currencies,
  prices,
  disabled,
  selectDisabled,
  onSelect,
  onToggle,
  onPrice,
}: CatalogPriceRowsProps) {
  // Hooks
  const { priceTable: copy } = useCopy(catalogsContent)
  const fmt = useFormat()

  // Helpers
  const adjusted = (paise: number) =>
    adjustmentBp === null ? paise : Math.round((paise * (10_000 + adjustmentBp)) / 10_000)
  const labelOf = (v: VariantRow) => {
    const sub = variantName(v, row.variants.length)
    return sub ? `${row.title} · ${sub}` : row.title
  }
  const storePrice = (v: VariantRow) =>
    v.pricePaise === null ? copy.noPrice : fmt.money(v.pricePaise)

  const priceCells = (v: VariantRow) => {
    const label = labelOf(v)
    if (!editable) {
      const compare =
        includeCompareAt &&
        v.mrpPaise !== null &&
        v.pricePaise !== null &&
        v.mrpPaise > v.pricePaise
          ? fmt.money(adjusted(v.mrpPaise))
          : '—'
      return (
        <>
          <td className={`${CELL} text-right tabular-nums`}>
            {v.pricePaise === null ? copy.noPrice : fmt.money(adjusted(v.pricePaise))}
          </td>
          <td className={`${CELL} text-right tabular-nums text-muted-foreground`}>{compare}</td>
          {extraCells > 0 ? <td className={CELL} colSpan={extraCells} /> : null}
        </>
      )
    }
    return currencies.map((currency) => {
      const fixed = draftOf(prices, v.variantId, currency)
      const compareLabel = currencies.length > 1 ? copy.compareAtIn(currency) : copy.compareAt
      return (
        <Fragment key={currency}>
          <td className={`${CELL} text-right`}>
            <Input
              inputMode="decimal"
              aria-label={`${copy.priceIn(currency)}: ${label}`}
              placeholder={copy.auto}
              title={copy.autoHelp}
              value={fixed?.amount ?? ''}
              disabled={disabled}
              onChange={(e) => onPrice(v.variantId, label, currency, 'amount', e.target.value)}
              className="ml-auto w-28 text-right"
            />
          </td>
          <td className={`${CELL} text-right`}>
            <Input
              inputMode="decimal"
              aria-label={`${compareLabel}: ${label}`}
              placeholder={copy.none}
              title={copy.compareAtHelp}
              value={fixed?.compareAt ?? ''}
              disabled={disabled}
              onChange={(e) => onPrice(v.variantId, label, currency, 'compareAt', e.target.value)}
              className="ml-auto w-28 text-right"
            />
          </td>
        </Fragment>
      )
    })
  }
  const range = () => {
    const priced = row.variants.flatMap((v) => (v.pricePaise === null ? [] : [v.pricePaise]))
    if (priced.length === 0) return copy.noPrice
    const low = Math.min(...priced)
    const high = Math.max(...priced)
    return low === high ? fmt.money(low) : `${fmt.money(low)} – ${fmt.money(high)}`
  }

  // Render logic
  const single = row.variants.length <= 1
  const only = row.variants[0]
  /** The other currencies' columns, empty beside one price in rupees. */
  const extraCells = Math.max(0, currencies.length - 1) * 2

  return (
    <>
      <tr className={selected ? 'bg-muted/40' : undefined}>
        <td className={`${CELL} w-10`}>
          <Checkbox
            aria-label={copy.selectProduct(row.title)}
            checked={selected}
            disabled={selectDisabled}
            onCheckedChange={(on) => onSelect(on === true)}
          />
        </td>
        <td className={CELL}>
          <span className="flex min-w-0 items-center gap-3">
            <ProductThumb url={row.imageUrl} />
            <span className="flex min-w-0 flex-col items-start">
              <span className="truncate text-ink-strong">{row.title}</span>
              {single ? (
                only?.sku ? (
                  <span className="truncate text-caption text-muted-foreground">{only.sku}</span>
                ) : null
              ) : (
                <button
                  type="button"
                  aria-expanded={expanded}
                  className="inline-flex items-center gap-1 rounded text-caption text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={onToggle}
                >
                  {copy.variants(row.variants.length)}
                  {expanded ? (
                    <ChevronUpIcon className="size-3.5" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  )}
                </button>
              )}
            </span>
            {showMembership ? (
              <StatusChip tone={row.included ? 'success' : 'neutral'}>
                {row.included ? copy.included : copy.excluded}
              </StatusChip>
            ) : null}
          </span>
        </td>
        <td className={`${CELL} text-right tabular-nums text-muted-foreground`}>
          {single && only ? storePrice(only) : range()}
        </td>
        {single && only ? priceCells(only) : <td className={CELL} colSpan={2 + extraCells} />}
      </tr>
      {!single && expanded
        ? row.variants.map((v) => (
            <tr key={v.variantId}>
              <td className={CELL} />
              <td className={`${CELL} pl-14`}>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-body text-ink-strong">
                    {variantName(v, row.variants.length) ?? row.title}
                  </span>
                  {v.sku ? (
                    <span className="truncate text-caption text-muted-foreground">{v.sku}</span>
                  ) : null}
                </span>
              </td>
              <td className={`${CELL} text-right tabular-nums text-muted-foreground`}>
                {storePrice(v)}
              </td>
              {priceCells(v)}
            </tr>
          ))
        : null}
    </>
  )
}
