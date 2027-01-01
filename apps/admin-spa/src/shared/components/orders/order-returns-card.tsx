'use client'

import { Plus, TriangleAlert } from '@commerce/ui/icons'
import { Alert, AlertDescription, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import DataCardSkeleton from '@/components/layout/data-card-skeleton'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import CreateReturnDialog from '@/components/returns/create-return-dialog'
import { orderReturnsContent } from '@/data/returns'
import { useCopy, useFormat } from '@/hooks/use-copy'
import type { Loaded } from '@/hooks/use-load'
import type { Formatters } from '@/lib/format'
import OrderRequestRow from './order-request-row'
import type { OrderReturns } from './use-order-returns'

type OrderReturnsCardProps = {
  orderId: string
  /** The page's one read (`useOrderReturns`). A failed one hides the card, as one with nothing to show. */
  returns: Pick<Loaded<OrderReturns | null>, 'data' | 'failed'>
  /** Imported orders are a record: no new returns. */
  readOnly: boolean
  /**
   * The card will most likely show (a shipped order can be returned): hold its place with a
   * skeleton while it loads instead of popping in. An unshipped order draws nothing meanwhile,
   * since its card usually stays hidden.
   */
  expected?: boolean
  onChanged: () => void
}

/** One line about the return window, in the shop owner's words. */
function windowLine(copy: typeof orderReturnsContent, fmt: Formatters, s: OrderReturns): string {
  const e = s.eligibility
  if (e.why === 'disabled') return copy.disabled
  if (!e.closesAt) return copy.notDelivered
  return e.why === 'window_closed'
    ? copy.windowClosed(fmt.date(e.closesAt))
    : copy.windowOpen(fmt.date(e.closesAt))
}

/** The order page's Returns card: an RTO task banner first, then every return on the order. */
export default function OrderReturnsCard({
  orderId,
  returns: { data: state, failed },
  readOnly,
  expected = false,
  onChanged,
}: OrderReturnsCardProps) {
  // Hooks
  const copy = useCopy(orderReturnsContent)
  const fmt = useFormat()
  const [creating, setCreating] = useState(false)

  // Event handlers
  const handleCreated = () => {
    setCreating(false)
    onChanged()
  }

  // Early returns
  if (!state) return expected && !failed ? <DataCardSkeleton fields={1} lines={1} /> : null

  // Render logic
  const openRto = state.returns.filter((r) => r.kind === 'rto' && r.status === 'received')
  const canCreate = !readOnly && state.eligibility.lines.some((l) => l.returnable > 0)

  // No returns and none can be made (unshipped, imported): no empty card (audit #12).
  if (state.returns.length === 0 && !canCreate) return null

  return (
    <DataCard
      title={copy.title}
      action={
        canCreate ? (
          <Button variant="outline" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            {copy.create}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {openRto.map((r) => (
          <Alert
            key={r.id}
            tone="danger"
            action={
              <Button
                size="sm"
                render={<Link href={`/orders/returns/${r.id}`} />}
                nativeButton={false}
              >
                {copy.open}
              </Button>
            }
          >
            <TriangleAlert aria-hidden="true" />
            <AlertTitle>{copy.rtoBanner}</AlertTitle>
            <AlertDescription>{copy.rtoHint}</AlertDescription>
          </Alert>
        ))}
        {state.returns.length === 0 ? (
          <EmptyState variant="inline" body={copy.none} />
        ) : (
          <ul className="flex flex-col divide-y divide-border">
            {state.returns.map((r) => (
              <OrderRequestRow key={r.id} request={r} />
            ))}
          </ul>
        )}
        {/* An imported order takes no online returns, so there is no window to tell. */}
        {readOnly ? null : (
          <p className="text-caption text-muted-foreground">{windowLine(copy, fmt, state)}</p>
        )}
      </div>
      {canCreate ? (
        <CreateReturnDialog
          orderId={orderId}
          state={state}
          open={creating}
          onClose={() => setCreating(false)}
          onDone={handleCreated}
        />
      ) : null}
    </DataCard>
  )
}
