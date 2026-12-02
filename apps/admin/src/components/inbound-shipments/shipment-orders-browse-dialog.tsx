'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Dialog, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useEffect, useState } from 'react'
import SearchField from '@/components/fields/search-field'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import EmptyState from '@/components/layout/empty-state'
import InlineState from '@/components/states/inline-state'
import { inboundShipmentFormContent } from '@/data/purchasing'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'

type Row = Awaited<ReturnType<typeof api.purchaseOrders.list>>['rows'][number]

type ShipmentOrdersBrowseDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  shipmentId: string
  /** Adds the ticked purchase orders; the dialog closes once it resolves. */
  onAdd: (purchaseOrderIds: string[]) => Promise<void>
}

/** Purchase orders still to come in: the ones a shipment can carry. */
const OPEN_PO_STATUSES = ['draft', 'ordered', 'partially_received'] as const

/**
 * Browse for the inbound shipment's Purchase orders card: the open purchase orders, newest
 * first, with supplier, units, total and expected date, ticked and added together. One already
 * on a shipment shows which and cannot be ticked.
 */
export default function ShipmentOrdersBrowseDialog({
  open,
  onOpenChange,
  shipmentId,
  onAdd,
}: ShipmentOrdersBrowseDialogProps) {
  // Hooks
  const { orders: copy } = useCopy(inboundShipmentFormContent)
  const fmt = useFormat()
  // `attempt` re-runs the same search after Try again.
  const [request, setRequest] = useState({ search: '', attempt: 0 })
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    if (!open) return
    let stale = false
    setFailed(false)
    const timer = setTimeout(
      () => {
        api.purchaseOrders
          .list({
            search: request.search.trim() || undefined,
            statuses: [...OPEN_PO_STATUSES],
            perPage: 50,
          })
          .then((r) => !stale && setRows(r.rows))
          .catch(() => {
            if (stale) return
            setRows([])
            setFailed(true)
          })
      },
      request.search ? 250 : 0,
    )
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [open, request])

  // Helpers
  const takenBy = (r: Row): string | null => {
    if (!r.inboundShipmentId) return null
    if (r.inboundShipmentId === shipmentId) return copy.onThis
    return copy.onShipment(
      copy.shipmentLabel(r.inboundShipmentNumber ?? 0, r.inboundShipmentReference ?? null),
    )
  }

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setRequest({ search: '', attempt: 0 })
      setPicked(new Set())
      setRows(null)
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

  const handleAdd = async () => {
    setAdding(true)
    try {
      await onAdd([...picked])
      handleOpenChange(false)
    } finally {
      setAdding(false)
    }
  }

  // Render logic
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent panel className="h-[min(85svh,40rem)]">
        <DialogHeader className="pb-3">
          <DialogTitle>{copy.browseTitle}</DialogTitle>
        </DialogHeader>
        <div className="px-4 pb-3">
          <SearchField
            aria-label={copy.browseSearch}
            placeholder={copy.browseSearch}
            value={request.search}
            onChange={(e) => setRequest((r) => ({ ...r, search: e.target.value }))}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain border-t">
          {rows === null ? (
            <div className="flex flex-col gap-3 p-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : failed ? (
            <div className="p-4">
              <InlineState
                kind="error"
                onRetry={() => setRequest((r) => ({ ...r, attempt: r.attempt + 1 }))}
              />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-4">
              <EmptyState variant="inline" body={copy.browseEmpty} />
            </div>
          ) : (
            <ul className="flex flex-col">
              {rows.map((r) => {
                const taken = takenBy(r)
                const id = `browse-po-${r.id}`
                return (
                  <li key={r.id} className="border-line border-b last:border-b-0">
                    <label
                      htmlFor={id}
                      className={
                        taken
                          ? 'flex items-center gap-3 px-4 py-3 opacity-60'
                          : 'flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-muted'
                      }
                    >
                      <Checkbox
                        id={id}
                        checked={picked.has(r.id) || taken !== null}
                        disabled={taken !== null || adding}
                        onCheckedChange={() => handleToggle(r.id)}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="text-body-strong">{copy.number(r.number)}</span>
                          <span className="min-w-0 truncate text-body">{r.supplierName}</span>
                        </span>
                        <span className="truncate text-caption text-muted-foreground">
                          {taken ??
                            (r.expectedAt
                              ? copy.expected(fmt.date(r.expectedAt))
                              : copy.noExpected)}
                        </span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end">
                        <span className="text-body tabular-nums">{fmt.money(r.totalPaise)}</span>
                        <span className="text-caption text-muted-foreground tabular-nums">
                          {copy.units(r.units)}
                        </span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <span className="text-caption text-muted-foreground">{copy.selected(picked.size)}</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              {copy.cancel}
            </Button>
            <Button disabled={picked.size === 0 || adding} loading={adding} onClick={handleAdd}>
              <Plus aria-hidden="true" />
              {copy.add(picked.size)}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
