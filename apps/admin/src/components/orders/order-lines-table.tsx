import { RefreshCw } from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import ProductThumb from '@/components/products/product-thumb'
import RowMenu from '@/components/table/row-menu'
import { orderActionsMenuContent } from '@/data/order-actions-menu'
import { orderDetailContent } from '@/data/order-detail'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { orderActionIcon } from '@/lib/order-action-menu'
import { routes } from '@/lib/routes'
import type { OrderLine } from './order-detail-types'
import { useLineNotes } from './order-line-notes'

type LineRow = {
  line: OrderLine
  /** How many of the line this list is about (only the unfulfilled part on "Order lines"). */
  quantity: number
}

type OrderLinesTableProps = {
  rows: LineRow[]
  /** Fulfilled card: "Mark as unfulfilled" in each row's ⋯; undefined hides it. */
  onUnfulfil?: ((lineId: string) => void) | undefined
  /** Fulfilled card: "Add tracking" (its parcel has no shipment) in each row's ⋯; undefined hides it. */
  onAddTracking?: (() => void) | undefined
}

function variantOf(line: OrderLine): string {
  return line.variantTitle && line.variantTitle !== 'Default' ? line.variantTitle : ''
}

/**
 * The lines of an order section (Figma "Orders / Order detail" › Unfulfilled): one row per line,
 * no column header. A 2.25rem thumb, the title over "variant · SKU", then the price with a "× qty" pill and
 * the line total on the right; rows split by the border colour, edge to edge in the card.
 */
export default function OrderLinesTable({ rows, onUnfulfil, onAddTracking }: OrderLinesTableProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const menu = useCopy(orderActionsMenuContent)
  const fmt = useFormat()
  const notes = useLineNotes()

  return (
    <ul className="flex flex-col">
      {rows.map(({ line, quantity }) => {
        const sub = [variantOf(line), line.sku ? `${copy.items.columns.sku} ${line.sku}` : '']
          .filter(Boolean)
          .join(' · ')
        return (
          <li
            key={line.id}
            className="flex items-center gap-3 border-border border-t px-4 py-3 first:border-t-0"
          >
            <ProductThumb
              url={line.imageUrl}
              className="size-9 rounded-lg border border-border bg-muted"
            />
            <span className="flex min-w-0 flex-1 flex-col">
              {/* The name opens the product; a menu holding only "View product" is gone (#21). */}
              {line.productId ? (
                <Link
                  href={routes.products.detail(line.productId)}
                  className="truncate text-body text-ink-strong hover:underline"
                  title={line.title ?? undefined}
                >
                  {line.title}
                </Link>
              ) : (
                <span
                  className="truncate text-body text-ink-strong"
                  title={line.title ?? undefined}
                >
                  {line.title}
                </span>
              )}
              {sub ? (
                <span className="truncate text-xs text-muted-foreground" title={sub}>
                  {sub}
                </span>
              ) : null}
              {(notes[line.id] ?? []).map((n) => (
                <span key={n.href} className="flex items-start gap-1 text-xs text-muted-foreground">
                  <RefreshCw aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
                  <span>
                    {n.text}{' '}
                    <Link href={n.href} className="text-link underline-offset-2 hover:underline">
                      {n.link}
                    </Link>
                  </span>
                </span>
              ))}
            </span>
            {/* Shopify's order line: the price paid for one, then "× n" in a small pill. The
                line stores no list price or share of the order discount, so nothing is struck. */}
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              {fmt.money(line.unitPricePaise)}
              <span className="rounded-[0.375rem] bg-muted px-1.5 py-0.5 text-foreground">
                × {quantity}
              </span>
            </span>
            <span className="w-20 shrink-0 text-right text-body font-medium text-ink-strong tabular-nums">
              {fmt.money(line.unitPricePaise * quantity)}
            </span>
            {(line.productId && line.sku) || onUnfulfil || onAddTracking ? (
              <RowMenu
                items={[
                  {
                    label: copy.items.viewProduct,
                    href: line.productId ? routes.products.detail(line.productId) : undefined,
                    hidden: !line.productId || !line.sku,
                  },
                  {
                    label: copy.items.stockForSku,
                    href: `${routes.stock.inventory()}?query=${encodeURIComponent(line.sku ?? '')}`,
                    hidden: !line.productId || !line.sku,
                  },
                  {
                    label: copy.items.unfulfilLine,
                    // Same icon as More actions › Ship › Mark as unfulfilled.
                    icon: orderActionIcon('markNotShipped'),
                    onSelect: onUnfulfil ? () => onUnfulfil(line.id) : undefined,
                    hidden: !onUnfulfil,
                    separatorBefore: Boolean(line.productId && line.sku),
                  },
                  // Same words and icon as More actions › Ship › Add tracking.
                  {
                    label: menu.labels.addTracking,
                    icon: orderActionIcon('addTracking'),
                    onSelect: onAddTracking,
                    hidden: !onAddTracking,
                    separatorBefore: Boolean(line.productId && line.sku) && !onUnfulfil,
                  },
                ]}
              />
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
