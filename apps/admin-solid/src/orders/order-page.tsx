import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronDownIcon,
  CircleDashed,
  Copy,
  CreditCard,
  MoreHorizontal,
  Pencil,
  Printer,
  RotateCcw,
  ShoppingBag,
  Truck,
  Package,
} from '@commerce/ui/icons'
import { useQuery } from '@tanstack/solid-query'
import { Link } from '@tanstack/solid-router'
import { createMemo, For, Match, Show, Switch } from 'solid-js'
import { methodLabel, paidMethod } from '@/components/orders/order-detail-types'
import { orderStatusCardsContent, orderNotesCardContent } from '@/data/order-cards'
import { orderDetailContent } from '@/data/order-detail'
import { orderNextStepContent } from '@/data/order-next-step'
import { ordersContent } from '@/data/orders'
import { shownPaymentStatus } from '@/lib/order-next-move'
import { routes } from '@/lib/routes'
import { api, type ApiResult } from '~/lib/api'
import { phoneDisplay, stateName } from '~/lib/contact'
import { useCopy, useFormat } from '~/lib/copy'
import { orderRoute } from '~/router'
import { Button, ButtonLink, buttonVariants } from '~/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuLinkItem, DropdownMenuTrigger } from '~/ui/dropdown-menu'
import { Skeleton } from '~/ui/skeleton'
import { StatusChip } from '~/ui/status-chip'
import { StatusLabel } from '~/ui/status-label'
import { Card, CardHeader, StatusCardTitle } from './card'
import { ProductThumb } from './columns'
import PageHeader from './page-header'

type Order = ApiResult<typeof api.orders.get>
const OLD_ADMIN = 'http://localhost:3200'

/**
 * The order page (apps/admin components/orders/order-view.tsx), read-only in this trial: header
 * with chips and neighbours, the next step, the items still to ship, payment, timeline; notes,
 * customer, address and tags on the side. Every action opens the same order in today's admin.
 */
export default function OrderPage() {
  const params = orderRoute.useParams()
  const order = useQuery(() => ({
    queryKey: ['orders', 'get', params().id],
    queryFn: () => api.orders.get({ id: params().id }),
  }))
  const neighbours = useQuery(() => ({
    queryKey: ['orders', 'neighbours', params().id],
    queryFn: () => api.orders.neighbours({ id: params().id }),
  }))
  return (
    <div class="mx-auto flex w-full max-w-[75rem] flex-col gap-6 px-4 pt-4 pb-6 md:px-6 md:pt-5 md:pb-8">
      <Show when={order.data} fallback={<OrderSkeleton failed={order.isError} />}>
        {(o) => <OrderView order={o()} previousId={neighbours.data?.previous?.id} nextId={neighbours.data?.next?.id} />}
      </Show>
    </div>
  )
}

function OrderSkeleton(props: { failed: boolean }) {
  return (
    <Show when={!props.failed} fallback={<p class="text-body text-destructive">{useCopy(ordersContent).loadFailed}</p>}>
      <Skeleton class="h-4 w-20" />
      <div class="flex items-center gap-4">
        <Skeleton class="size-10 rounded-lg" />
        <div class="flex flex-col gap-2">
          <Skeleton class="h-7 w-48" />
          <Skeleton class="h-4 w-72" />
        </div>
      </div>
      <Skeleton class="h-24 w-full rounded-lg" />
      <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23.5rem]">
        <Skeleton class="h-64 rounded-lg" />
        <Skeleton class="h-64 rounded-lg" />
      </div>
    </Show>
  )
}

function OrderView(props: { order: Order; previousId?: string; nextId?: string }) {
  const copy = useCopy(orderDetailContent)
  const list = useCopy(ordersContent)
  const step = useCopy(orderNextStepContent)
  const cards = useCopy(orderStatusCardsContent)
  const notesCopy = useCopy(orderNotesCardContent)
  const fmt = useFormat()
  const o = () => props.order
  const oldHref = (suffix = '') => `${OLD_ADMIN}${routes.orders.detail(o().id)}${suffix}`

  const paid = () => paidMethod(o() as never)
  const paidVia = () => (paid() ? methodLabel(paid() as string, copy) : null)
  const closed = () => o().status !== 'open'
  const toShip = () => !closed() && o().fulfillmentStatus === 'unfulfilled' && o().paymentStatus === 'paid'
  const unshipped = createMemo(() =>
    o().lines.filter((l: Line) => l.requiresShipping && l.fulfilledQuantity < l.quantity),
  )
  const unshippedCount = () => unshipped().reduce((n: number, l: Line) => n + (l.quantity - l.fulfilledQuantity), 0)
  const shipped = createMemo(() => o().lines.filter((l: Line) => l.fulfilledQuantity > 0))
  const itemCount = () => o().lines.reduce((n: number, l: Line) => n + l.quantity, 0)
  const tax = () => o().taxBreakdown as { taxPaise: number } | null
  const address = () => o().shippingAddress
  const billingSame = () => !o().billingAddress || o().billingAddressId === o().shippingAddressId
  const nextKind = (): 'ship' | 'transit' | 'done' | 'cancelled' | 'collect' | null => {
    if (o().status === 'cancelled') return 'cancelled'
    if (o().fulfillmentStatus === 'delivered') return 'done'
    if (o().paymentStatus !== 'paid' && o().paymentMethod !== 'cod' && o().status === 'open') return 'collect'
    if (unshippedCount() > 0 && o().status === 'open') return 'ship'
    if (['fulfilled', 'shipped', 'partially_delivered'].includes(o().fulfillmentStatus)) return 'transit'
    return null
  }

  return (
    <>
      <PageHeader
        title={copy.title(o().number)}
        back={
          <Link
            to="/orders"
            class="inline-flex w-fit items-center gap-1 rounded-md text-body text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeftIcon class="size-4" />
            {copy.back}
          </Link>
        }
        lead={
          <span class="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted text-foreground shadow-input [&_svg]:size-5">
            <ShoppingBag />
          </span>
        }
        badges={
          <>
            <Show when={closed()}>
              <StatusLabel kind="order" value={o().status} />
            </Show>
            <StatusLabel kind="orderPayment" value={shownPaymentStatus(o())} />
            <Show
              when={toShip()}
              fallback={
                <Show when={!(o().status === 'cancelled' && o().fulfillmentStatus === 'unfulfilled')}>
                  <StatusLabel kind="fulfilment" value={o().fulfillmentStatus} />
                </Show>
              }
            >
              <StatusChip tone="info">{list.toShip}</StatusChip>
            </Show>
            <Show when={o().isTest}>
              <StatusChip tone="attention" title={list.testChipHint}>
                {list.testChip}
              </StatusChip>
            </Show>
            <Show when={o().marketName}>
              <StatusChip tone="neutral" variant="outline">
                {copy.payment.foreign.market(o().marketName ?? '')}
              </StatusChip>
            </Show>
          </>
        }
        summary={
          <>
            {copy.placed(fmt.dateTime(o().placedAt), fmt.ago(o().placedAt))}
            <Show when={paidVia()}>
              {' · '}
              {copy.paidVia}: {paidVia()}
            </Show>
          </>
        }
        actions={
          <>
            <div class="flex items-center">
              <Show when={props.previousId} fallback={<span class={buttonVariants({ variant: 'ghost', size: 'icon-sm' }) + ' opacity-40'}><ChevronLeftIcon /></span>}>
                {(id) => (
                  <Link to="/orders/$id" params={{ id: id() }} aria-label={copy.previous} title={copy.previous} class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}>
                    <ChevronLeftIcon />
                  </Link>
                )}
              </Show>
              <Show when={props.nextId} fallback={<span class={buttonVariants({ variant: 'ghost', size: 'icon-sm' }) + ' opacity-40'}><ChevronRightIcon /></span>}>
                {(id) => (
                  <Link to="/orders/$id" params={{ id: id() }} aria-label={copy.next} title={copy.next} class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}>
                    <ChevronRightIcon />
                  </Link>
                )}
              </Show>
            </div>
            <ButtonLink variant="outline" href={oldHref('/edit')}>
              <Pencil />
              Edit
            </ButtonLink>
            <ButtonLink variant="outline" href={oldHref()}>
              <RotateCcw />
              {copy.actions.refund}
            </ButtonLink>
            <ButtonLink variant="outline" href={oldHref()}>
              <Printer />
              {copy.actions.printShort}
            </ButtonLink>
            <DropdownMenu placement="bottom-end">
              <DropdownMenuTrigger class={buttonVariants({ variant: 'outline' })}>
                {copy.actions.more}
                <ChevronDownIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent class="min-w-56">
                <DropdownMenuLinkItem href={oldHref()}>{copy.actions.fulfil}</DropdownMenuLinkItem>
                <DropdownMenuLinkItem href={oldHref()}>{copy.actions.cancel}</DropdownMenuLinkItem>
                <DropdownMenuLinkItem href={oldHref()}>{copy.actions.viewStatusPage}</DropdownMenuLinkItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      <Switch>
        <Match when={nextKind() === 'ship'}>
          <NextStep
            eyebrow={step.eyebrow.next}
            icon={<Truck />}
            title={step.ship.title(unshippedCount())}
            body={
              o().paymentMethod === 'cod' && o().paymentStatus !== 'paid'
                ? step.ship.cod(fmt.money(o().totalPaise))
                : paidVia()
                  ? step.ship.paid(paidVia() ?? '')
                  : step.ship.free
            }
            actions={
              <>
                <ButtonLink variant="outline" href={oldHref()}>
                  <Package />
                  {step.ship.action}
                </ButtonLink>
                <ButtonLink href={oldHref('/ship')}>
                  <Truck />
                  {step.ship.create}
                </ButtonLink>
              </>
            }
          />
        </Match>
        <Match when={nextKind() === 'collect'}>
          <NextStep eyebrow={step.eyebrow.next} icon={<CreditCard />} title={step.collect.title(fmt.money(o().balance?.balancePaise ?? o().totalPaise))} body={step.collect.body} />
        </Match>
        <Match when={nextKind() === 'transit'}>
          <NextStep eyebrow={step.eyebrow.progress} icon={<Truck />} title={step.transit.title(address()?.name ?? step.transit.fallbackName)} body={step.transit.noTracking} />
        </Match>
        <Match when={nextKind() === 'done'}>
          <NextStep
            tone="done"
            eyebrow={step.eyebrow.done}
            icon={<Package />}
            title={o().deliveredAt ? step.done.title(fmt.date(o().deliveredAt as string)) : step.done.titleNoDate}
            body={step.done.body(address()?.name ?? step.transit.fallbackName, null)}
          />
        </Match>
        <Match when={nextKind() === 'cancelled'}>
          <NextStep tone="closed" eyebrow={step.eyebrow.closed} icon={<ShoppingBag />} title={step.cancelled.title} body={step.cancelled.body} />
        </Match>
      </Switch>

      <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23.5rem]">
        <div class="flex min-w-0 flex-col gap-6">
          <Show when={unshipped().length > 0 && o().status !== 'cancelled'}>
            <Card>
              <CardHeader
                title={
                  <StatusCardTitle icon={<CircleDashed />} tone="attention">
                    {copy.unfulfilled.heading}
                    <StatusChip tone="attention">{copy.unfulfilled.itemsCount(unshippedCount())}</StatusChip>
                  </StatusCardTitle>
                }
              />
              <Show when={o().parcels[0]?.locationName}>
                <p class="-mb-2 px-(--card-spacing) text-caption text-muted-foreground">{cards.shipsFrom(o().parcels[0]?.locationName ?? '')}</p>
              </Show>
              <LineRows lines={unshipped()} remaining />
            </Card>
          </Show>
          <Show when={shipped().length > 0}>
            <Card>
              <CardHeader
                title={
                  <StatusCardTitle icon={<Package />} tone="success">
                    {copy.unfulfilled.fulfilled}
                  </StatusCardTitle>
                }
              />
              <LineRows lines={shipped()} />
            </Card>
          </Show>

          <Card>
            <CardHeader
              title={
                <StatusCardTitle icon={<CreditCard />} tone={o().paymentStatus === 'paid' ? 'success' : 'attention'}>
                  {copy.payment.heading}
                  <StatusLabel kind="orderPayment" value={shownPaymentStatus(o())} />
                </StatusCardTitle>
              }
              action={
                <ButtonLink variant="outline" size="sm" href={oldHref('/edit')}>
                  <Pencil />
                  Edit order
                </ButtonLink>
              }
            />
            <dl class="flex flex-col gap-2 px-(--card-spacing)">
              <Row label={<>{copy.items.subtotal} <span class="ml-3 text-muted-foreground">{copy.unfulfilled.itemsCount(itemCount())}</span></>} value={fmt.money(o().subtotalPaise)} />
              <Show when={o().discountPaise > 0}>
                <Row label={`${copy.items.orderDiscount}${o().discountCode ? ` (${o().discountCode})` : ''}`} value={`−${fmt.money(o().discountPaise)}`} />
              </Show>
              <Row label={copy.items.shipping} value={fmt.money(o().shippingPaise)} />
              <Show when={o().paymentAdjustmentPaise}>
                <Row label={o().paymentAdjustmentLabel ?? copy.items.fee} value={fmt.money(o().paymentAdjustmentPaise ?? 0)} />
              </Show>
              <Show when={tax()?.taxPaise}>
                <Row label={copy.items.gstIncluded} value={fmt.money(tax()?.taxPaise ?? 0)} />
              </Show>
              <div class="my-1 h-px bg-border" />
              <Row strong label={copy.items.total} value={fmt.money(o().totalPaise)} />
              <div class="my-1 h-px bg-border" />
              <Row label={copy.items.paidByCustomer} value={fmt.money(o().balance?.capturedPaise ?? 0)} />
              <Show when={(o().balance?.refundedPaise ?? 0) > 0}>
                <Row label={copy.items.refunded} value={`−${fmt.money(o().balance?.refundedPaise ?? 0)}`} />
              </Show>
              <Show when={(o().balance?.balancePaise ?? 0) > 0}>
                <Row strong label={copy.items.balanceOwed} value={fmt.money(o().balance?.balancePaise ?? 0)} />
              </Show>
            </dl>
          </Card>

          <Card>
            <CardHeader title={copy.timeline.heading} />
            <ol class="flex flex-col gap-4 px-(--card-spacing)">
              <For each={[...o().notes].reverse()}>
                {(n) => (
                  <li class="flex gap-3">
                    <span class="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/50" />
                    <div class="flex min-w-0 flex-col">
                      <span class="text-body text-foreground">{(n as { body?: string }).body ?? ''}</span>
                      <span class="text-caption text-muted-foreground">{fmt.dateTime((n as { createdAt: string }).createdAt)}</span>
                    </div>
                  </li>
                )}
              </For>
              <For each={o().payments}>
                {(p) => (
                  <li class="flex gap-3">
                    <span class="mt-1.5 size-2 shrink-0 rounded-full bg-success" />
                    <div class="flex min-w-0 flex-col">
                      <span class="text-body text-foreground">
                        {copy.timeline.paymentCaptured} · {fmt.money(p.amountPaise)} · {methodLabel(p.provider, copy)}
                      </span>
                      <span class="text-caption text-muted-foreground">{fmt.dateTime(p.createdAt)}</span>
                    </div>
                  </li>
                )}
              </For>
              <li class="flex gap-3">
                <span class="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
                <div class="flex min-w-0 flex-col">
                  <span class="text-body text-foreground">{copy.timeline.placed}</span>
                  <span class="text-caption text-muted-foreground">{fmt.dateTime(o().placedAt)}</span>
                </div>
              </li>
            </ol>
          </Card>
        </div>

        <aside class="flex min-w-0 flex-col gap-6">
          <Card>
            <CardHeader
              title={notesCopy.title}
              action={
                <a href={oldHref()} aria-label={notesCopy.edit} title={notesCopy.edit} class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}>
                  <Pencil />
                </a>
              }
            />
            <p class={`px-(--card-spacing) text-body ${o().customerNote ? 'text-foreground' : 'text-muted-foreground'}`}>
              {o().customerNote ?? notesCopy.empty}
            </p>
          </Card>

          <Card>
            <CardHeader
              title={copy.customer.heading}
              action={
                <Button variant="ghost" size="icon-sm" aria-label={copy.actions.more}>
                  <MoreHorizontal />
                </Button>
              }
            />
            <div class="flex flex-col gap-1 px-(--card-spacing) text-body">
              <Show when={o().customer} fallback={<span class="text-muted-foreground">{copy.customer.guest}</span>}>
                {(c) => (
                  <>
                    <a href={`${OLD_ADMIN}${routes.customers.detail(c().id)}`} class="text-info hover:underline">
                      {c().name ?? c().email}
                    </a>
                    <a href={`${OLD_ADMIN}${routes.orders.list()}?query=${encodeURIComponent(c().email ?? '')}`} class="text-info hover:underline">
                      {copy.customer.orderCount(o().customerOrderNumber ?? 1, o().customerOrders ?? 1)}
                    </a>
                  </>
                )}
              </Show>
              <Show when={o().email}>
                <span class="text-foreground">{o().email}</span>
              </Show>
              <Show when={o().phone}>
                <span class="text-foreground tabular-nums">{phoneDisplay(o().phone)}</span>
              </Show>
            </div>
          </Card>

          <Card>
            <CardHeader
              title={copy.customer.address}
              action={
                <span class="flex items-center">
                  <Button variant="ghost" size="icon-sm" aria-label={copy.customer.copyAddress} title={copy.customer.copyAddress}>
                    <Copy />
                  </Button>
                  <Button variant="ghost" size="icon-sm" aria-label={copy.actions.more}>
                    <MoreHorizontal />
                  </Button>
                </span>
              }
            />
            <div class="flex flex-col px-(--card-spacing) text-body">
              <Show when={address()} fallback={<span class="text-muted-foreground">{copy.customer.noAddress}</span>}>
                {(a) => (
                  <address class="flex flex-col not-italic text-foreground">
                    <span>{a().name}</span>
                    <span>{a().line1}</span>
                    <Show when={a().line2}>
                      <span>{a().line2}</span>
                    </Show>
                    <span>
                      {a().city}, {stateName(a().stateCode)} {a().pincode}
                    </span>
                    <Show when={a().phone}>
                      <span class="tabular-nums">{phoneDisplay(a().phone)}</span>
                    </Show>
                  </address>
                )}
              </Show>
              <span class="mt-4 font-medium text-foreground">{copy.customer.billingAddress}</span>
              <Show when={billingSame()} fallback={<span class="text-foreground">{o().billingAddress?.line1}</span>}>
                <span class="text-muted-foreground">{copy.customer.billingSameShort}</span>
              </Show>
            </div>
          </Card>

          <Show when={o().tags.length > 0}>
            <Card>
              <CardHeader title={copy.tags.heading} />
              <div class="flex flex-wrap gap-1.5 px-(--card-spacing)">
                <For each={o().tags}>{(t) => <StatusChip dot={false}>{t}</StatusChip>}</For>
              </div>
            </Card>
          </Show>
        </aside>
      </div>
    </>
  )
}

type Line = Order['lines'][number]

/** Line rows as on the Unfulfilled / Fulfilled cards: thumb, title and SKU, price × qty, total. */
function LineRows(props: { lines: Line[]; remaining?: boolean }) {
  const copy = useCopy(orderDetailContent)
  const fmt = useFormat()
  return (
    <ul class="flex flex-col border-t border-border">
      <For each={props.lines}>
        {(l) => {
          const qty = () => (props.remaining ? l.quantity - l.fulfilledQuantity : l.fulfilledQuantity)
          return (
            <li class="flex items-center gap-3 border-b border-border px-(--card-spacing) py-3 last:border-b-0">
              <ProductThumb url={l.imageUrl} />
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-body text-foreground">{l.title}</span>
                <Show when={l.variantTitle && l.variantTitle !== 'Default'}>
                  <span class="truncate text-caption text-muted-foreground">{l.variantTitle}</span>
                </Show>
                <Show when={l.sku}>
                  <span class="truncate text-period text-muted-foreground">
                    {copy.items.sku} {l.sku}
                  </span>
                </Show>
              </div>
              <span class="flex shrink-0 items-center gap-2 text-caption text-muted-foreground tabular-nums">
                {fmt.money(l.unitPricePaise)}
                <span class="rounded-sm border border-border px-1 text-foreground">×{qty()}</span>
              </span>
              <span class="w-20 shrink-0 text-right text-body font-medium tabular-nums">{fmt.money(l.unitPricePaise * qty())}</span>
              <Button variant="ghost" size="icon-sm" aria-label={copy.actions.more}>
                <MoreHorizontal />
              </Button>
            </li>
          )
        }}
      </For>
    </ul>
  )
}

function Row(props: { label: import('solid-js').JSX.Element; value: string; strong?: boolean }) {
  return (
    <div class={`flex items-center justify-between gap-4 text-body ${props.strong ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
      <dt>{props.label}</dt>
      <dd class={`tabular-nums ${props.strong ? '' : 'text-foreground'}`}>{props.value}</dd>
    </div>
  )
}

const TONES = {
  action: { box: 'border-info-border bg-info-soft', tile: 'border-primary/20 bg-primary-soft text-primary', eyebrow: 'text-primary' },
  done: { box: 'border-success-border bg-success-soft', tile: 'border-transparent bg-success text-white', eyebrow: 'text-success' },
  closed: { box: 'border-border bg-card', tile: 'border-primary/20 bg-primary-soft text-muted-foreground', eyebrow: 'text-muted-foreground' },
} as const

/** The next-step banner (components/layout/next-step-banner.tsx). */
function NextStep(props: {
  tone?: keyof typeof TONES
  eyebrow: string
  icon: import('solid-js').JSX.Element
  title: string
  body: string
  actions?: import('solid-js').JSX.Element
}) {
  const t = () => TONES[props.tone ?? 'action']
  return (
    <section role="region" aria-label={props.eyebrow} class={`flex w-full flex-col items-stretch gap-4 rounded-lg border p-4 text-left md:px-5 ${t().box}`}>
      <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div class="flex min-w-0 items-start gap-3">
          <span class={`flex size-10 shrink-0 items-center justify-center rounded-lg border shadow-input [&_svg]:size-5 ${t().tile}`}>{props.icon}</span>
          <div class="flex min-w-0 flex-col gap-0.5">
            <span class={`font-mono text-micro leading-4 font-medium tracking-[0.06em] uppercase ${t().eyebrow}`}>{props.eyebrow}</span>
            <h2 class="text-xl leading-7 font-semibold tracking-[-0.01em] text-ink-strong">{props.title}</h2>
            <p class="text-caption leading-[1.1875rem] font-normal text-muted-foreground">{props.body}</p>
          </div>
        </div>
        <Show when={props.actions}>
          <div class="flex flex-wrap items-center gap-2">{props.actions}</div>
        </Show>
      </div>
    </section>
  )
}
