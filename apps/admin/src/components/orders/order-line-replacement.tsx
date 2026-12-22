import { CornerDownRight } from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import ProductThumb from '@/components/products/product-thumb'
import { orderRequestsContent } from '@/data/order-requests'
import { useCopy } from '@/hooks/use-copy'
import type { OrderLine } from './order-detail-types'
import type { LineReplacement } from './order-requests'

type OrderLineReplacementProps = {
  /** The old order's line; a same-item replacement shows its picture and name. */
  line: OrderLine
  replacement: LineReplacement
}

/**
 * The row under a replaced product (decision A, 22 Dec): indented behind a return arrow, the same
 * item with a bold green "Replacement" badge and a link to the new order ("#2624 · 21 Dec"). No
 * border above it, so it reads as part of the crossed-out row.
 */
export default function OrderLineReplacement({ line, replacement }: OrderLineReplacementProps) {
  // Hooks
  const copy = useCopy(orderRequestsContent)

  // Render logic
  const variant = line.variantTitle && line.variantTitle !== 'Default' ? line.variantTitle : ''

  return (
    <li className="flex items-center gap-2 pr-4 pb-3 pl-7">
      <CornerDownRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <ProductThumb
        url={line.imageUrl}
        className="size-8 rounded-lg border border-success-border bg-muted"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 max-w-max flex-1 basis-16 truncate text-body text-ink-strong">
            {line.title}
          </span>
          <StatusChip tone="success" dot={false} className="shrink-0 font-semibold">
            {copy.replacement.label}
          </StatusChip>
        </span>
        <span className="truncate text-period text-muted-foreground">
          {variant ? `${variant} · ` : null}
          <Link
            href={replacement.href}
            className="font-medium text-link underline-offset-2 hover:underline"
          >
            {replacement.link}
          </Link>
          {replacement.after ? ` ${replacement.after}` : null}
        </span>
      </span>
      <span className="shrink-0 rounded-[0.375rem] bg-muted px-1.5 py-0.5 text-period text-foreground tabular-nums">
        × {replacement.quantity}
      </span>
    </li>
  )
}
