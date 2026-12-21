import type { OverviewChannel } from '@commerce/api'
import type { MouseEvent } from 'react'
import CustomerAvatar from '@/components/customers/customer-avatar'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import OrderLinesPopover from '@/components/orders/order-lines-popover'
import { orderStage } from '@/components/orders/order-stage'
import ProductThumb from '@/components/products/product-thumb'
import StatusLabel from '@/components/status/status-label'
import type { ResourceColumnSpec } from '@/components/table/resource-table'
import { CHANNEL_LABELS } from '@/data/growth'
import { ordersContent } from '@/data/orders'
import { useCopy } from '@/hooks/use-copy'
import type { api } from '@/lib/api-client'
import type { Formatters } from '@/lib/format'
import { courierName } from '@/lib/order-list-filters'
import { shownPaymentStatus } from '@/lib/order-next-move'
import { phoneForDisplay } from '@/lib/phone-display'
import { routes } from '@/lib/routes'

type Item = Awaited<ReturnType<typeof api.orders.list>>['items'][number]

/* A link inside a row: the row's own click (which navigates) must not also run. Ctrl/Cmd-click
   then opens a new tab only, and a plain click is handled by the link alone. */
function stopRowClick(e: MouseEvent) {
  e.stopPropagation()
}

/** A tracking link typed by hand is linked only when it is a web address. */
function webUrl(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null
}

/* Figma "Table / Cell · Avatar": a 24px muted initials disc, the customer's name 14/20 medium
   and their email 12/16 muted beneath (owner: a Customer column of its own; owner 29 Nov 2026:
   keep these taller two-line rows, no compact rows). */
function CustomerCell({ item }: { item: Item }) {
  // Hooks
  const copy = useCopy(ordersContent)

  // Render logic
  const who = item.customerName ?? item.email ?? copy.guest
  return (
    <span className="flex items-center gap-3 text-left">
      <CustomerAvatar
        name={item.customerName}
        email={item.email}
        className="size-6 bg-muted font-medium text-foreground"
      />
      <span className="min-w-0">
        <span className="line-clamp-1 text-body font-medium text-ink-strong">{who}</span>
        {item.customerName && item.email ? (
          <span className="line-clamp-1 text-period text-muted-foreground">{item.email}</span>
        ) : null}
      </span>
    </span>
  )
}

/* The Delivery column's method: the booked courier, else local delivery or pickup, else the
   checkout's shipping rate, else "Shipping" (Shopify's Delivery method). */
function deliveryMethod(o: Item, copy: typeof ordersContent): string {
  if (o.deliveryProvider) return courierName(o.deliveryProvider)
  if (o.localDelivery) return copy.deliveryMethod[o.localDelivery]
  return o.shippingRateName ?? copy.deliveryMethod.shipping
}

/* Figma "Table / Cell · Thumb": a 32px radius-6 muted thumb on a border, the first line title
   13/19 and a muted 12/16 "+n more" under it. */
function ProductCell({ item }: { item: Item }) {
  // Hooks
  const copy = useCopy(ordersContent)

  // Render logic
  const extra = item.lineCount - 1
  return (
    <span className="flex items-center gap-3 text-left">
      {/* No picture, or one that fails to load, shows the image icon (Figma Thumb cell). */}
      <ProductThumb url={item.firstLineImage} className="rounded-[0.375rem]" />
      <span className="min-w-0">
        <span className="line-clamp-1 text-caption font-normal text-foreground">
          {item.firstLineTitle ?? copy.guest}
        </span>
        {extra > 0 ? (
          <span className="block">
            <OrderLinesPopover
              orderId={item.id}
              lineCount={item.lineCount}
              label={copy.moreLines(extra)}
            />
          </span>
        ) : null}
      </span>
    </span>
  )
}

/** The Orders list's columns (Figma "Orders · List", "State · Columns open"). */
export function orderColumns(
  copy: typeof ordersContent,
  fmt: Formatters,
): ResourceColumnSpec<Item>[] {
  return [
    {
      id: 'number',
      title: copy.columns.order,
      sortValue: (o) => o.number,
      sortTitle: copy.sortTitles.order,
      sortRank: 1,
      hideable: false,
      className: 'w-[7%]',
      minWidth: 7,
      render: (o) => (
        <span className="flex flex-col items-start gap-0.5">
          {/* Cancelled reads as gone at a glance, like Shopify's struck-through rows (audit #6). */}
          {/* A real link (#1008): middle-click and Ctrl-click open the order in a new tab. */}
          <Link
            href={routes.orders.detail(o.id)}
            onClick={stopRowClick}
            className={
              o.status === 'cancelled'
                ? 'rounded-sm text-body font-medium text-muted-foreground line-through tabular-nums hover:underline'
                : 'rounded-sm text-body font-medium text-ink-strong tabular-nums hover:underline'
            }
          >
            #{o.number}
          </Link>
          {/* Chips go under the number: beside it they ran over the customer (21 Dec 2026). */}
          {o.archivedAt ? <StatusChip>{copy.archivedChip}</StatusChip> : null}
          {o.isTest ? (
            <span title={copy.testChipHint}>
              <StatusChip tone="attention">{copy.testChip}</StatusChip>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'customer',
      title: copy.columns.customer,
      sortValue: (o) => (o.customerName ?? o.email ?? '').toLowerCase(),
      sortTitle: copy.sortTitles.customer,
      sortRank: 3,
      className: 'w-[16%] whitespace-normal',
      minWidth: 12,
      render: (o) => <CustomerCell item={o} />,
    },
    {
      id: 'product',
      title: copy.columns.product,
      className: 'w-[16%] whitespace-normal',
      minWidth: 12,
      render: (o) => <ProductCell item={o} />,
    },
    {
      id: 'date',
      title: copy.columns.date,
      sortValue: (o) => new Date(o.placedAt).getTime(),
      sortLabels: { desc: copy.sortNewest, asc: copy.sortOldest },
      sortRank: 0,
      minWidth: 7.5,
      render: (o) => (
        <span className="text-caption font-normal text-muted-foreground tabular-nums">
          {fmt.when(o.placedAt)}
        </span>
      ),
    },
    {
      id: 'total',
      title: copy.columns.total,
      sortValue: (o) => o.totalPaise,
      sortRank: 2,
      align: 'end',
      minWidth: 6,
      // Markets: the total as the shopper paid it, with our rupee figure small beneath.
      render: (o) => (
        <span
          className={
            o.status === 'cancelled'
              ? 'flex flex-col items-end font-medium text-muted-foreground line-through tabular-nums'
              : 'flex flex-col items-end font-medium tabular-nums'
          }
        >
          {o.presentmentCurrency &&
          o.presentmentCurrency !== 'INR' &&
          o.presentmentTotalMinor !== null ? (
            <>
              {fmt.moneyIn(o.presentmentTotalMinor, o.presentmentCurrency)}
              <span className="text-caption font-normal text-muted-foreground">
                {fmt.money(o.totalPaise)}
              </span>
            </>
          ) : (
            fmt.money(o.totalPaise)
          )}
        </span>
      ),
    },
    {
      id: 'payment',
      title: copy.columns.payment,
      sortValue: (o) => o.paymentStatus,
      sortTitle: copy.sortTitles.payment,
      sortRank: 4,
      align: 'center',
      minWidth: 6.5,
      render: (o) => (
        <StatusLabel kind="orderPayment" value={shownPaymentStatus(o)} variant="soft" />
      ),
    },
    {
      id: 'fulfilment',
      title: copy.columns.fulfilment,
      sortValue: (o) => o.fulfillmentStatus,
      sortTitle: copy.sortTitles.fulfilment,
      sortRank: 5,
      align: 'center',
      minWidth: 7,
      render: (o) => <StatusLabel kind="fulfilment" value={o.fulfillmentStatus} variant="soft" />,
    },
    {
      id: 'status',
      title: copy.columns.status,
      align: 'center',
      minWidth: 6.5,
      render: (o) => {
        if (o.onHold) return <StatusChip tone="attention">{copy.holdChip}</StatusChip>
        if (
          o.status === 'open' &&
          o.fulfillmentStatus === 'unfulfilled' &&
          // Authorised: the money is held and taken on shipping; Payment shows "Authorised".
          (o.paymentStatus === 'paid' || o.paymentStatus === 'authorized')
        )
          return <StatusChip tone="info">{copy.toShip}</StatusChip>
        const stage = orderStage(o)
        // Shopify's Delivery status words for a packed order: label made, then with the courier.
        const label =
          stage.kind === 'fulfilment' && (stage.value === 'fulfilled' || stage.value === 'shipped')
            ? copy.deliveryStage[stage.value]
            : undefined
        return <StatusLabel kind={stage.kind} value={stage.value} label={label} variant="soft" />
      },
    },
    {
      id: 'channel',
      title: copy.columns.channel,
      className: 'w-[7%]',
      minWidth: 6,
      render: (o) => (
        <span className="block truncate text-caption font-normal text-muted-foreground">
          {o.googleAds
            ? copy.googleAds
            : (CHANNEL_LABELS[o.channel as OverviewChannel] ?? CHANNEL_LABELS.untracked)}
        </span>
      ),
    },
    {
      id: 'tags',
      title: copy.columns.tags,
      className: 'w-[10%] whitespace-normal',
      minWidth: 7,
      render: (o) =>
        o.tags.length ? (
          // A long tag ("Essential Preorder") is cut with "…" inside the column instead of
          // running into Delivery; hover shows it whole.
          <span className="flex min-w-0 flex-wrap gap-1">
            {o.tags.slice(0, 2).map((t) => (
              <StatusChip key={t} className="max-w-full min-w-0">
                <span className="truncate" title={t}>
                  {t}
                </span>
              </StatusChip>
            ))}
            {o.tags.length > 2 ? (
              <span className="text-period text-muted-foreground">+{o.tags.length - 2}</span>
            ) : null}
          </span>
        ) : null,
    },
    {
      id: 'items',
      title: copy.columns.items,
      sortValue: (o) => o.itemCount,
      align: 'end',
      minWidth: 5,
      render: (o) => <span className="tabular-nums">{fmt.number(o.itemCount)}</span>,
    },
    {
      id: 'delivery',
      title: copy.columns.delivery,
      sortValue: (o) => deliveryMethod(o, copy).toLowerCase(),
      minWidth: 7,
      // The method, not the status (that is the Status column's): Delhivery, Pickup, Standard.
      render: (o) => {
        const method = deliveryMethod(o, copy)
        const tracking = webUrl(o.trackingUrl)
        return tracking ? (
          // The courier's tracking page, in a new tab (#1008); middle-click works too.
          <a
            href={tracking}
            target="_blank"
            rel="noopener noreferrer"
            title={copy.trackDelivery}
            onClick={stopRowClick}
            className="block truncate text-caption text-foreground underline-offset-2 hover:underline"
          >
            {method}
          </a>
        ) : (
          <span className="block truncate text-caption text-foreground">{method}</span>
        )
      },
    },
    {
      id: 'phone',
      title: copy.columns.phone,
      render: (o) => (
        <span className="tabular-nums">{o.shipPhone ? phoneForDisplay(o.shipPhone) : ''}</span>
      ),
    },
    {
      id: 'city',
      title: copy.columns.city,
      minWidth: 7,
      sortValue: (o) => (o.shipCity ?? '').toLowerCase(),
      render: (o) => o.shipCity ?? '',
    },
  ]
}
