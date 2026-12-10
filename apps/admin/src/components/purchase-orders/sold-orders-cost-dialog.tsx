'use client'

import { ReceiptIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import InlineState from '@/components/states/inline-state'
import StatusLabel from '@/components/status/status-label'
import { soldOrdersCostContent } from '@/data/purchasing'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'

type Loaded = Awaited<ReturnType<typeof api.purchaseOrders.soldLines>>
type Line = Loaded['lines'][number]

type SoldOrdersCostDialogProps = {
  purchaseOrderId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After lines took the cost, so the page can refresh. */
  onDone: () => void
}

/** Where the line's cost came from: "PO #16", "Estimated", "At sale" or "No cost". */
function sourceOf(line: Line, copy: typeof soldOrdersCostContent): string {
  if (line.costAtSalePaise === null) return copy.noCost
  if (line.costPurchaseOrderNumber !== null) return copy.fromPo(line.costPurchaseOrderNumber)
  return line.costEstimated ? copy.estimated : copy.atSale
}

/**
 * "Use this cost on sold orders": the sold order lines of this purchase order's products, with
 * their cost now and where it came from. The merchant ticks the ones that really ship from this
 * order (nothing is ticked at first) and they take its landed cost, linked to it.
 */
export default function SoldOrdersCostDialog({
  purchaseOrderId,
  open,
  onOpenChange,
  onDone,
}: SoldOrdersCostDialogProps) {
  // Hooks
  const copy = useCopy(soldOrdersCostContent)
  const fmt = useFormat()
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    let stale = false
    setFailed(false)
    api.purchaseOrders
      .soldLines({ id: purchaseOrderId })
      .then((r) => !stale && setData(r))
      .catch(() => {
        if (stale) return
        setData(null)
        setFailed(true)
      })
    return () => {
      stale = true
    }
  }, [open, purchaseOrderId])

  // Event handlers
  const handleRetry = () => {
    setFailed(false)
    api.purchaseOrders
      .soldLines({ id: purchaseOrderId })
      .then(setData)
      .catch(() => setFailed(true))
  }

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setPicked(new Set())
      setData(null)
    }
    onOpenChange(next)
  }

  const handleToggle = (id: string) => {
    setPicked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleApply = async () => {
    setBusy(true)
    try {
      const { lines } = await api.purchaseOrders.applyCostToSoldLines({
        id: purchaseOrderId,
        lineIds: [...picked],
      })
      toast.success(copy.done(lines))
      handleOpenChange(false)
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const poNumber = data?.purchaseOrderNumber ?? 0

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent panel busy={busy} className="h-[min(85svh,44rem)]">
        <DialogHeader className="pb-3">
          <DialogTitle>{copy.title(poNumber)}</DialogTitle>
          <DialogDescription>{copy.body}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t">
          {failed ? (
            <div className="p-4">
              <InlineState kind="error" onRetry={handleRetry} />
            </div>
          ) : data === null ? (
            <div className="flex flex-col gap-3 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : data.lines.length === 0 ? (
            <div className="p-4">
              <EmptyState variant="inline" body={copy.empty} />
            </div>
          ) : (
            <ul className="flex flex-col">
              {data.lines.map((l) => {
                const id = `sold-line-${l.lineId}`
                const blocked = l.linked || l.newCostPaise === null
                const note = l.linked ? copy.linked : l.newCostPaise === null ? copy.noLanded : null
                return (
                  <li key={l.lineId} className="border-line border-b last:border-b-0">
                    <label
                      htmlFor={id}
                      className={
                        blocked
                          ? 'flex items-center gap-3 px-4 py-3 opacity-60'
                          : 'flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-muted'
                      }
                    >
                      <Checkbox
                        id={id}
                        checked={picked.has(l.lineId) || l.linked}
                        disabled={blocked || busy}
                        onCheckedChange={() => handleToggle(l.lineId)}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <Link
                            href={routes.orders.detail(l.orderId)}
                            target="_blank"
                            className="text-body-strong underline-offset-4 hover:underline"
                          >
                            {copy.order(l.orderNumber)}
                          </Link>
                          <span className="min-w-0 truncate text-body">
                            {[l.title, l.variantTitle].filter(Boolean).join(' · ')}
                            {l.quantity > 1 ? ` × ${l.quantity}` : ''}
                          </span>
                        </span>
                        <span className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
                          <span className="truncate">{copy.placed(fmt.date(l.placedAt))}</span>
                          <StatusLabel kind="fulfilment" value={l.fulfillmentStatus} size="sm" />
                        </span>
                        {note ? (
                          <span className="text-caption text-muted-foreground">{note}</span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 flex-col items-end text-right">
                        <span className="text-body tabular-nums">
                          {l.costAtSalePaise === null
                            ? copy.noCost
                            : copy.costNow(fmt.money(l.costAtSalePaise), sourceOf(l, copy))}
                        </span>
                        {l.newCostPaise !== null && !l.linked ? (
                          <span className="text-caption text-muted-foreground tabular-nums">
                            {copy.newCost(fmt.money(l.newCostPaise))}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-caption text-muted-foreground">
            {data?.capped ? `${copy.capped(data.lines.length)} ` : ''}
            {copy.selected(picked.size)}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              {copy.cancel}
            </Button>
            <Button disabled={picked.size === 0 || busy} loading={busy} onClick={handleApply}>
              <ReceiptIcon aria-hidden="true" />
              {copy.confirm(poNumber, picked.size)}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
