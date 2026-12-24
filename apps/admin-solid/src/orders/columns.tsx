import { ChevronDown, ImageIcon } from '@commerce/ui/icons'
import { Link } from '@tanstack/solid-router'
import type { JSX } from 'solid-js'
import { createSignal, For, Show } from 'solid-js'
import { orderStage } from '@/components/orders/order-stage'
import { CHANNEL_LABELS } from '@/data/growth'
import type { ordersContent } from '@/data/orders'
import type { Formatters } from '@/lib/format'
import { initials } from '@/lib/initials'
import { shownPaymentStatus } from '@/lib/order-next-move'
import type { ApiResult, api } from '~/lib/api'
import { StatusChip } from '~/ui/status-chip'
import { StatusLabel } from '~/ui/status-label'

export type OrderRow = ApiResult<typeof api.orders.listPage>['result']['items'][number]

export type Column = {
  id: string
  title: string
  align?: 'start' | 'center' | 'end'
  class?: string
  /** Narrowest the column may get, in rem (the table scrolls sideways below the sum). */
  minWidth?: number
  sortValue?: (o: OrderRow) => string | number
  sortTitle?: string
  sortLabels?: { desc: string; asc: string }
  hideable?: boolean
  render: (o: OrderRow) => JSX.Element
}

/** The columns the list starts with hidden (apps/admin lib/order-list-table.ts). */
export const ORDER_HIDDEN_COLUMNS = ['fulfilment', 'channel', 'items', 'phone', 'city']

const courierName = (id: string) => id.replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
const webUrl = (url: string | null) => (url && /^https?:\/\//i.test(url) ? url : null)

/** A store image or the image glyph when there is none or it fails (Figma "Table / Cell · Thumb"). */
export function ProductThumb(props: { url: string | null; class?: string }) {
  const [failed, setFailed] = createSignal(false)
  return (
    <span
      class={`flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-card text-muted-foreground ${props.class ?? ''}`}
    >
      <Show when={props.url && !failed()} fallback={<ImageIcon class="size-4" />}>
        <img src={props.url ?? ''} alt="" loading="lazy" class="size-7 bg-media object-contain" onError={() => setFailed(true)} />
      </Show>
    </span>
  )
}

function deliveryMethod(o: OrderRow, copy: typeof ordersContent): string {
  if (o.deliveryProvider) return courierName(o.deliveryProvider)
  if (o.localDelivery) return copy.deliveryMethod[o.localDelivery as keyof typeof copy.deliveryMethod]
  return o.shippingRateName ?? copy.deliveryMethod.shipping
}

/** The Orders list's columns: apps/admin lib/order-columns.tsx, cell for cell. */
export function orderColumns(copy: typeof ordersContent, fmt: Formatters): Column[] {
  return [
    {
      id: 'number',
      title: copy.columns.order,
      sortValue: (o) => o.number,
      sortTitle: copy.sortTitles.order,
      hideable: false,
      class: 'w-[7%]',
      minWidth: 7,
      render: (o) => (
        <span class="flex flex-col items-start gap-0.5">
          <Link
            to="/orders/$id"
            params={{ id: o.id }}
            onClick={(e: MouseEvent) => e.stopPropagation()}
            class={
              o.status === 'cancelled'
                ? 'rounded-sm text-body font-medium text-muted-foreground line-through tabular-nums hover:underline'
                : 'rounded-sm text-body font-medium text-ink-strong tabular-nums hover:underline'
            }
          >
            #{o.number}
          </Link>
          <Show when={o.archivedAt}>
            <StatusChip>{copy.archivedChip}</StatusChip>
          </Show>
          <Show when={o.isTest}>
            <StatusChip tone="attention" title={copy.testChipHint}>
              {copy.testChip}
            </StatusChip>
          </Show>
        </span>
      ),
    },
    {
      id: 'customer',
      title: copy.columns.customer,
      sortValue: (o) => (o.customerName ?? o.email ?? '').toLowerCase(),
      sortTitle: copy.sortTitles.customer,
      class: 'w-[16%] whitespace-normal',
      minWidth: 12,
      render: (o) => (
        <span class="flex items-center gap-3 text-left">
          <span
            aria-hidden="true"
            class="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-period font-medium text-foreground"
          >
            {initials(o.customerName, o.email)}
          </span>
          <span class="min-w-0">
            <span class="line-clamp-1 text-body font-medium text-ink-strong">{o.customerName ?? o.email ?? copy.guest}</span>
            <Show when={o.customerName && o.email}>
              <span class="line-clamp-1 text-period text-muted-foreground">{o.email}</span>
            </Show>
          </span>
        </span>
      ),
    },
    {
      id: 'product',
      title: copy.columns.product,
      class: 'w-[16%] whitespace-normal',
      minWidth: 12,
      render: (o) => (
        <span class="flex items-center gap-3 text-left">
          <ProductThumb url={o.firstLineImage} class="rounded-[0.375rem]" />
          <span class="min-w-0">
            <span class="line-clamp-1 text-caption font-normal text-foreground">{o.firstLineTitle ?? copy.guest}</span>
            <Show when={o.lineCount > 1}>
              <span class="inline-flex items-center gap-0.5 text-period text-muted-foreground">
                {copy.moreLines(o.lineCount - 1)}
                <ChevronDown class="size-3" />
              </span>
            </Show>
          </span>
        </span>
      ),
    },
    {
      id: 'date',
      title: copy.columns.date,
      sortValue: (o) => new Date(o.placedAt).getTime(),
      sortLabels: { desc: copy.sortNewest, asc: copy.sortOldest },
      minWidth: 7.5,
      render: (o) => <span class="text-caption font-normal text-muted-foreground tabular-nums">{fmt.when(o.placedAt)}</span>,
    },
    {
      id: 'total',
      title: copy.columns.total,
      sortValue: (o) => o.totalPaise,
      align: 'end',
      minWidth: 6,
      render: (o) => (
        <span
          class={
            o.status === 'cancelled'
              ? 'flex flex-col items-end font-medium text-muted-foreground line-through tabular-nums'
              : 'flex flex-col items-end font-medium tabular-nums'
          }
        >
          <Show
            when={o.presentmentCurrency && o.presentmentCurrency !== 'INR' && o.presentmentTotalMinor !== null}
            fallback={fmt.money(o.totalPaise)}
          >
            {fmt.moneyIn(o.presentmentTotalMinor ?? 0, o.presentmentCurrency ?? 'INR')}
            <span class="text-caption font-normal text-muted-foreground">{fmt.money(o.totalPaise)}</span>
          </Show>
        </span>
      ),
    },
    {
      id: 'payment',
      title: copy.columns.payment,
      sortValue: (o) => o.paymentStatus,
      sortTitle: copy.sortTitles.payment,
      align: 'center',
      minWidth: 6.5,
      render: (o) => <StatusLabel kind="orderPayment" value={shownPaymentStatus(o)} />,
    },
    {
      id: 'fulfilment',
      title: copy.columns.fulfilment,
      sortValue: (o) => o.fulfillmentStatus,
      sortTitle: copy.sortTitles.fulfilment,
      align: 'center',
      minWidth: 7,
      render: (o) => <StatusLabel kind="fulfilment" value={o.fulfillmentStatus} />,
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
          (o.paymentStatus === 'paid' || o.paymentStatus === 'authorized')
        )
          return <StatusChip tone="info">{copy.toShip}</StatusChip>
        const stage = orderStage(o)
        const label =
          stage.kind === 'fulfilment' && (stage.value === 'fulfilled' || stage.value === 'shipped')
            ? copy.deliveryStage[stage.value as keyof typeof copy.deliveryStage]
            : undefined
        return <StatusLabel kind={stage.kind} value={stage.value} label={label} />
      },
    },
    {
      id: 'channel',
      title: copy.columns.channel,
      class: 'w-[7%]',
      minWidth: 6,
      render: (o) => (
        <span class="block truncate text-caption font-normal text-muted-foreground">
          {o.googleAds ? copy.googleAds : (CHANNEL_LABELS[o.channel as keyof typeof CHANNEL_LABELS] ?? CHANNEL_LABELS.untracked)}
        </span>
      ),
    },
    {
      id: 'tags',
      title: copy.columns.tags,
      class: 'w-[10%] whitespace-normal',
      minWidth: 7,
      render: (o) => (
        <Show when={o.tags.length}>
          <span class="flex min-w-0 flex-wrap gap-1">
            <For each={o.tags.slice(0, 2)}>
              {(t) => (
                <StatusChip class="max-w-full min-w-0">
                  <span class="truncate" title={t}>
                    {t}
                  </span>
                </StatusChip>
              )}
            </For>
            <Show when={o.tags.length > 2}>
              <span class="text-period text-muted-foreground">+{o.tags.length - 2}</span>
            </Show>
          </span>
        </Show>
      ),
    },
    {
      id: 'items',
      title: copy.columns.items,
      sortValue: (o) => o.itemCount,
      align: 'end',
      minWidth: 5,
      render: (o) => <span class="tabular-nums">{fmt.number(o.itemCount)}</span>,
    },
    {
      id: 'delivery',
      title: copy.columns.delivery,
      sortValue: (o) => deliveryMethod(o, copy).toLowerCase(),
      minWidth: 7,
      render: (o) => (
        <Show when={webUrl(o.trackingUrl)} fallback={<span class="block truncate text-caption text-foreground">{deliveryMethod(o, copy)}</span>}>
          {(url) => (
            <a
              href={url()}
              target="_blank"
              rel="noopener noreferrer"
              title={copy.trackDelivery}
              onClick={(e) => e.stopPropagation()}
              class="block truncate text-caption text-foreground underline-offset-2 hover:underline"
            >
              {deliveryMethod(o, copy)}
            </a>
          )}
        </Show>
      ),
    },
    {
      id: 'phone',
      title: copy.columns.phone,
      render: (o) => <span class="tabular-nums">{o.shipPhone ?? ''}</span>,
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
