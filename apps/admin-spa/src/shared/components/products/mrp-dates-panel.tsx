'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import DateField from '@/components/fields/date-field'
import { productFormContent } from '@/data/product-form'
import { productSingleContent } from '@/data/product-form-single'
import { useCopy } from '@/hooks/use-copy'

type MrpDatesPanelProps = {
  saleStartsAt: string
  saleEndsAt: string
  onSaleStartsAt: (value: string) => void
  onSaleEndsAt: (value: string) => void
  /** Clears both dates and folds the panel back into its link. */
  onRemove: () => void
}

/**
 * The tinted "MRP dates" panel under Price and MRP (Figma 1219:1467): when the MRP shows struck
 * out, with Start, End and Remove dates.
 */
export default function MrpDatesPanel({
  saleStartsAt,
  saleEndsAt,
  onSaleStartsAt,
  onSaleEndsAt,
  onRemove,
}: MrpDatesPanelProps) {
  // Hooks
  const { pricing: formCopy } = useCopy(productFormContent)
  const { pricing: copy } = useCopy(productSingleContent)

  // Render logic
  return (
    <section
      aria-label={copy.datesHeading}
      className="flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-body font-medium text-ink-strong">{copy.datesHeading}</h3>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-caption text-muted-foreground underline"
          onClick={onRemove}
        >
          {copy.removeDates}
        </Button>
      </div>
      <div className="flex flex-col gap-3 md:flex-row">
        <div className="flex flex-col gap-1.5 md:flex-1">
          <FieldLabel htmlFor="sale-starts-at">{formCopy.expirationStart}</FieldLabel>
          <DateField id="sale-starts-at" value={saleStartsAt} onChange={(v) => onSaleStartsAt(v)} />
        </div>
        <div className="flex flex-col gap-1.5 md:flex-1">
          <FieldLabel htmlFor="sale-ends-at">{formCopy.expirationEnd}</FieldLabel>
          <DateField id="sale-ends-at" value={saleEndsAt} onChange={(v) => onSaleEndsAt(v)} />
        </div>
      </div>
      <FieldDescription>{formCopy.expirationHelp}</FieldDescription>
    </section>
  )
}
