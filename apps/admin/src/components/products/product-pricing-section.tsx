'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { useState } from 'react'
import MoneyInput from '@/components/fields/money-input'
import SwitchRow from '@/components/fields/switch-row'
import ChoiceCard from '@/components/layout/choice-card'
import { productFormContent } from '@/data/product-form'
import { productSingleContent } from '@/data/product-form-single'
import { rupees } from '@/data/products'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { Facets, VariantRow } from './form-state'
import MrpDatesPanel from './mrp-dates-panel'
import { type ProductTax, variantTax } from './product-tax'
import ProductTaxFields from './product-tax-fields'
import { profitMarginText } from './profit-margin'
import ZeroPriceWarning from './zero-price-warning'

type ProductPricingSectionProps = {
  variant: VariantRow
  /** Store GST defaults; without them a blank variant rate shows no breakdown. */
  gst?: Facets['gst'] | undefined
  taxIncluded: boolean
  saleStartsAt: string
  saleEndsAt: string
  /** The product's GST rate, edited under "Charge tax" (audit #135). */
  tax: ProductTax
  onTax: (tax: ProductTax) => void
  onVariant: (patch: Partial<VariantRow>) => void
  onTaxIncluded: (value: boolean) => void
  onSaleStartsAt: (value: string) => void
  onSaleEndsAt: (value: string) => void
}

/** Rupees saved against the compare-at price, or null when there is nothing to show. */
function savingPaise(price: string, mrp: string): number | null {
  const p = rupees.toPaise(price)
  const m = rupees.toPaise(mrp)
  if (p == null || m == null || m <= p) return null
  return m - p
}

/**
 * What the customer pays and what the store keeps, in paise, at `ratePercent`. Null when the
 * price is not a number yet.
 */
function gstSplit(price: string, ratePercent: number, taxIncluded: boolean) {
  const p = rupees.toPaise(price)
  if (p == null) return null
  const excl = taxIncluded ? Math.round((p * 100) / (100 + ratePercent)) : p
  const incl = taxIncluded ? p : Math.round((p * (100 + ratePercent)) / 100)
  return { incl, excl, gst: incl - excl }
}

/**
 * The Pricing card of a product with no options (Figma 1219:663 / 1219:1467): Price beside MRP,
 * then Cost per item beside the read-only Profit and Margin, then Charge tax. Sale dates fold
 * into "Schedule MRP dates" under MRP.
 */
export default function ProductPricingSection({
  variant,
  gst,
  taxIncluded,
  saleStartsAt,
  saleEndsAt,
  tax,
  onTax,
  onVariant,
  onTaxIncluded,
  onSaleStartsAt,
  onSaleEndsAt,
}: ProductPricingSectionProps) {
  // Hooks
  const { pricing: copy } = useCopy(productFormContent)
  const { pricing: singleCopy } = useCopy(productSingleContent)
  const fmt = useFormat()
  // Starts open when dates are already set.
  const [datesOpen, setDatesOpen] = useState(() => Boolean(saleStartsAt || saleEndsAt))

  // Event handlers
  const handleRemoveDates = () => {
    onSaleStartsAt('')
    onSaleEndsAt('')
    setDatesOpen(false)
  }

  // Render logic
  const saving = savingPaise(variant.price, variant.mrp)
  const mrpBelow =
    rupees.toPaise(variant.mrp) != null &&
    rupees.toPaise(variant.price) != null &&
    saving === null &&
    variant.mrp.trim() !== ''
  const mrpHelp = mrpBelow ? copy.mrpBelowPrice : saving ? copy.saving(fmt.money(saving)) : null
  const showDates = datesOpen || Boolean(saleStartsAt || saleEndsAt)

  const figures = profitMarginText(variant.price, variant.cost, fmt.money, singleCopy.empty)
  const billedRate = variantTax(tax, variant).gstRate
  const ownRate = billedRate === '' ? null : Number(billedRate)
  // Under the composition scheme no GST is charged, whatever the rate says.
  const rate = gst?.composition ? 0 : (ownRate ?? gst?.ratePercent ?? null)
  const pricePaise = rupees.toPaise(variant.price)
  const split = variant.taxable && rate ? gstSplit(variant.price, rate, taxIncluded) : null
  const taxLine = split
    ? copy.gstBreakdown(
        fmt.money(split.incl),
        fmt.money(split.excl),
        fmt.money(split.gst),
        rate ?? 0,
      )
    : pricePaise != null && (!variant.taxable || rate === 0)
      ? copy.noGst(fmt.money(pricePaise))
      : null

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 md:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="variant-price">{singleCopy.price}</FieldLabel>
          <MoneyInput
            size="kit"
            id="variant-price"
            value={variant.price}
            onChange={(price) => onVariant({ price })}
          />
          <ZeroPriceWarning variant={variant} />
          <FieldDescription>{singleCopy.priceHelp}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="variant-mrp">{`${copy.mrp} ${copy.mrpOptional}`}</FieldLabel>
          <MoneyInput
            size="kit"
            id="variant-mrp"
            value={variant.mrp}
            onChange={(mrp) => onVariant({ mrp })}
          />
          {mrpHelp || !showDates ? (
            <FieldDescription className="flex flex-wrap items-center gap-x-2">
              {mrpHelp ? <span>{mrpHelp}</span> : null}
              {mrpHelp && !showDates ? <span aria-hidden="true">·</span> : null}
              {showDates ? null : (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0 text-caption text-ink-strong underline"
                  aria-expanded={false}
                  onClick={() => setDatesOpen(true)}
                >
                  {singleCopy.scheduleDates}
                </Button>
              )}
            </FieldDescription>
          ) : null}
        </Field>
      </div>

      {showDates ? (
        <MrpDatesPanel
          saleStartsAt={saleStartsAt}
          saleEndsAt={saleEndsAt}
          onSaleStartsAt={onSaleStartsAt}
          onSaleEndsAt={onSaleEndsAt}
          onRemove={handleRemoveDates}
        />
      ) : null}

      <div className="grid gap-3 md:grid-cols-3">
        <Field>
          <FieldLabel htmlFor="variant-cost">{copy.cost}</FieldLabel>
          <MoneyInput
            size="kit"
            id="variant-cost"
            value={variant.cost}
            onChange={(cost) => onVariant({ cost })}
          />
          <FieldDescription>{copy.costHelp}</FieldDescription>
        </Field>
        <ReadOnlyFigure id="variant-profit" label={singleCopy.profit} value={figures.profit} />
        <ReadOnlyFigure id="variant-margin" label={singleCopy.margin} value={figures.margin} />
      </div>

      <div className="flex flex-col gap-3 border-border border-t pt-4">
        <SwitchRow
          id="variant-taxable"
          label={copy.taxable}
          description={
            taxLine ? (
              <span className="tabular-nums" aria-live="polite">
                {taxLine}
              </span>
            ) : (
              copy.taxableHelp
            )
          }
          checked={variant.taxable}
          onChange={(taxable) => onVariant({ taxable })}
          weight="normal"
        />
        {variant.taxable ? (
          <ProductTaxFields tax={tax} singleVariant part="rate" onChange={onTax} />
        ) : null}
        {variant.taxable ? (
          <Field>
            <FieldLabel>{copy.taxIncluded}</FieldLabel>
            <div className="grid gap-2 md:grid-cols-2">
              <ChoiceCard
                layout="row"
                showCheck
                label={copy.taxIncludedYes}
                selected={taxIncluded}
                onSelect={() => onTaxIncluded(true)}
              />
              <ChoiceCard
                layout="row"
                showCheck
                label={copy.taxIncludedNo}
                selected={!taxIncluded}
                onSelect={() => onTaxIncluded(false)}
              />
            </div>
            <FieldDescription>{copy.taxIncludedHelp}</FieldDescription>
          </Field>
        ) : null}
      </div>
    </div>
  )
}

type ReadOnlyFigureProps = { id: string; label: string; value: string }

/** A worked-out figure (Profit, Margin) in a field-shaped box nobody types in. */
function ReadOnlyFigure({ id, label, value }: ReadOnlyFigureProps) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        size="kit"
        id={id}
        value={value}
        readOnly
        tabIndex={-1}
        className="border-transparent bg-muted text-ink-strong tabular-nums shadow-none"
      />
    </Field>
  )
}
