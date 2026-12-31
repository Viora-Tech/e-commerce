'use client'

import { type PurchaseCurrency, parseAmountMinor } from '@commerce/core/inventory'
import { ExternalLink, Plus, Trash2 } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useState } from 'react'
import { variantLabel } from '@/components/inventory/variant-picker'
import KitThumb from '@/components/kit/kit-thumb'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import SelectProductsDialog, {
  type PickedProducts,
} from '@/components/products/select-products-dialog'
import { purchaseOrderFormContent } from '@/data/inventory'
import { useCopy } from '@/hooks/use-copy'
import { formatMinor } from '@/lib/money'
import { routes } from '@/lib/routes'
import { addPickedLines, isFreePoLine, type PoLine, toCount, withKind } from './form-state'
import LineKindField from './line-kind-field'
import LineWeightInput from './line-weight-input'

type PoLinesCardProps = {
  lines: PoLine[]
  currency: PurchaseCurrency
  /** Products and quantities are fixed (goods arrived, on a shipment, or cancelled). */
  locked: boolean
  /** Unit prices are fixed (on a shipment, or cancelled); after arrival they can be corrected. */
  pricesLocked: boolean
  /** HSN codes stay editable until the order is finished. */
  hsnLocked: boolean
  /** Show how much of each line has arrived. */
  showReceived: boolean
  /** The saved order, for saving weights; null while creating. */
  purchaseOrderId: string | null
  /** Each product's weight per unit in grams, by variant (from the saved order). */
  weights: Record<string, number | null>
  onChange: (lines: PoLine[]) => void
}

/** Narrow fixed columns leave the product name and SKU the rest; below 44rem the list scrolls. */
const ROW = 'grid-cols-[minmax(0,1fr)_4rem_6.5rem_5.5rem_5.5rem_5.5rem_2.5rem] gap-2'

function arrived(line: PoLine): string {
  const base = `${line.received} / ${toCount(line.quantity)}`
  return line.rejected > 0 ? `${base} (−${line.rejected})` : base
}

function badPrice(line: PoLine, currency: PurchaseCurrency): boolean {
  return (
    !isFreePoLine(line) &&
    line.unitPrice.trim() !== '' &&
    parseAmountMinor(line.unitPrice, currency) === null
  )
}

/**
 * Variants on the order with quantity, unit price in the order's currency and HSN code.
 * Products are added through the shared Select products dialog.
 */
export default function PoLinesCard({
  lines,
  currency,
  locked,
  pricesLocked,
  hsnLocked,
  showReceived,
  purchaseOrderId,
  weights,
  onChange,
}: PoLinesCardProps) {
  // Hooks
  const { lines: copy } = useCopy(purchaseOrderFormContent)
  const [picking, setPicking] = useState(false)

  // Helpers
  const patchLine = (index: number, patch: Partial<PoLine>) =>
    onChange(lines.map((l, i) => (i === index ? { ...l, ...patch } : l)))

  const lineTotal = (line: PoLine) =>
    formatMinor(
      isFreePoLine(line)
        ? 0
        : toCount(line.quantity) * (parseAmountMinor(line.unitPrice, currency) ?? 0),
      currency,
    )

  const kindLine = (index: number, next: Partial<Pick<PoLine, 'kind' | 'paidOriginal'>>) =>
    onChange(lines.map((l, i) => (i === index ? withKind(l, next) : l)))

  // Event handlers
  const handlePick = (picked: PickedProducts) => onChange(addPickedLines(lines, picked, currency))

  const handleRemove = (index: number) => onChange(lines.filter((_, i) => i !== index))

  // Render logic
  return (
    <DataCard
      title={copy.heading}
      count={lines.length}
      flush
      action={
        locked ? null : (
          <Button variant="outline" size="sm" onClick={() => setPicking(true)}>
            <Plus aria-hidden="true" />
            {copy.add}
          </Button>
        )
      }
    >
      {lines.length === 0 ? (
        <EmptyState
          variant="plain"
          size="lg"
          className="border-line border-t px-5"
          body={copy.empty}
        />
      ) : (
        <div className="overflow-x-auto">
          <ul className="flex min-w-[44rem] flex-col">
            <li
              className={`grid h-10 ${ROW} items-center border-line border-y bg-muted/50 px-5 text-caption font-medium text-muted-foreground`}
            >
              <span />
              <span className="text-right">{copy.quantity}</span>
              <span className="text-right">
                {copy.cost} ({currency})
              </span>
              <span className="text-right">{copy.weight}</span>
              <span>{copy.hsn}</span>
              <span className="text-right">{showReceived ? copy.received : copy.lineTotal}</span>
              <span />
            </li>
            {lines.map((line, i) => (
              <li
                key={line.variantId}
                className="flex flex-col gap-2 border-line border-b px-5 py-3 last:border-b-0"
              >
                <div className={`grid ${ROW} items-center`}>
                  <span className="flex min-w-0 items-center gap-2">
                    <KitThumb src={line.imageUrl} alt="" />
                    <span className="flex min-w-0 flex-col">
                      <Tooltip>
                        <TooltipTrigger render={<span className="flex min-w-0 text-body" />}>
                          {line.productId ? (
                            <a
                              href={routes.products.detail(line.productId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group/title flex min-w-0 items-center gap-1 hover:underline"
                            >
                              <span className="truncate">{variantLabel(line)}</span>
                              <ExternalLink
                                aria-hidden="true"
                                className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/title:opacity-100 group-focus-visible/title:opacity-100"
                              />
                              <span className="sr-only">{copy.openProduct}</span>
                            </a>
                          ) : (
                            <span className="truncate">{variantLabel(line)}</span>
                          )}
                        </TooltipTrigger>
                        <TooltipContent className="max-w-sm">{variantLabel(line)}</TooltipContent>
                      </Tooltip>
                      <span
                        className={cn(
                          'truncate text-caption text-muted-foreground',
                          line.sku && 'font-mono',
                        )}
                      >
                        {line.sku ?? copy.noSku}
                      </span>
                    </span>
                  </span>
                  <Input
                    aria-label={copy.quantity}
                    value={line.quantity}
                    inputMode="numeric"
                    disabled={locked}
                    className="text-right tabular-nums"
                    onChange={(e) => patchLine(i, { quantity: e.target.value })}
                  />
                  <Input
                    aria-label={copy.cost}
                    value={line.unitPrice}
                    inputMode="decimal"
                    placeholder="0"
                    disabled={pricesLocked || isFreePoLine(line)}
                    aria-invalid={badPrice(line, currency) || undefined}
                    className="text-right tabular-nums"
                    onChange={(e) => patchLine(i, { unitPrice: e.target.value })}
                  />
                  <LineWeightInput
                    purchaseOrderId={purchaseOrderId}
                    variantId={line.variantId}
                    grams={weights[line.variantId] ?? null}
                  />
                  <Input
                    aria-label={copy.hsn}
                    value={line.hsnCode}
                    inputMode="numeric"
                    maxLength={8}
                    placeholder="0000"
                    disabled={hsnLocked}
                    className="tabular-nums"
                    onChange={(e) => patchLine(i, { hsnCode: e.target.value })}
                  />
                  <span className="text-right text-body tabular-nums">
                    {showReceived ? arrived(line) : lineTotal(line)}
                  </span>
                  {locked || line.received + line.rejected > 0 ? (
                    <span />
                  ) : (
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label={copy.remove}
                      title={copy.remove}
                      onClick={() => handleRemove(i)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  )}
                </div>
                {!pricesLocked || line.kind !== 'normal' ? (
                  <div className="pl-10">
                    <LineKindField
                      line={line}
                      editable={!pricesLocked}
                      onChange={(next) => kindLine(i, next)}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
      {locked ? null : (
        <SelectProductsDialog open={picking} onOpenChange={setPicking} onConfirm={handlePick} />
      )}
    </DataCard>
  )
}
