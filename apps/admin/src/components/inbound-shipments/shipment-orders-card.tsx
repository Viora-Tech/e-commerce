'use client'

import { Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import RecordCombobox from '@/components/pickers/record-combobox'
import StatusLabel from '@/components/status/status-label'
import { inboundShipmentFormContent } from '@/data/purchasing'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import ShipmentOrdersBrowseDialog from './shipment-orders-browse-dialog'

type ShipmentOrdersCardProps = {
  shipmentId: string
  orders: Awaited<ReturnType<typeof api.inboundShipments.get>>['orders']
  onChanged: () => void
}

type Hit = Awaited<ReturnType<typeof api.purchaseOrders.list>>['rows'][number]

/** Purchase orders still to come in: what the empty search box offers first. */
const OPEN_PO_STATUSES = ['draft', 'ordered', 'partially_received'] as const

/**
 * The purchase orders that came in this shipment; adding or removing one recosts them all. The
 * search box offers the latest open ones before anything is typed; Browse lists them all to
 * tick several at once.
 */
export default function ShipmentOrdersCard({
  shipmentId,
  orders,
  onChanged,
}: ShipmentOrdersCardProps) {
  // Hooks
  const { orders: copy } = useCopy(inboundShipmentFormContent)
  const [search, setSearch] = useState('')
  const [results, setResults] = useState<Hit[]>([])
  const [busy, setBusy] = useState(false)
  const [focused, setFocused] = useState(false)
  const [browsing, setBrowsing] = useState(false)

  useEffect(() => {
    const term = search.trim()
    // Focused and empty: the latest open purchase orders, as Shopify's pickers offer.
    if (term === '' && !focused) {
      setResults([])
      return
    }
    let stale = false
    const timer = setTimeout(
      () => {
        api.purchaseOrders
          .list(
            term === ''
              ? { statuses: [...OPEN_PO_STATUSES], perPage: 8 }
              : { search: term, perPage: 8 },
          )
          .then((r) => !stale && setResults(r.rows))
          .catch(() => !stale && setResults([]))
      },
      term === '' ? 0 : 250,
    )
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [search, focused])

  // Helpers
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, String(err)))
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handleAdd = (purchaseOrderId: string) => {
    setSearch('')
    setResults([])
    return run(() => api.inboundShipments.attach({ id: shipmentId, purchaseOrderId }), copy.added)
  }

  const handleAddMany = async (ids: string[]) => {
    setBusy(true)
    let added = 0
    try {
      // One at a time: each attach recosts the shipment under its lock.
      for (const purchaseOrderId of ids) {
        await api.inboundShipments.attach({ id: shipmentId, purchaseOrderId })
        added += 1
      }
      toast.success(copy.addedMany(added))
    } catch (err) {
      toast.error(errorText(err, String(err)))
    } finally {
      setBusy(false)
      // Reload even after a failure part way: the ones before it were added.
      if (added > 0) onChanged()
    }
  }

  const handleRemove = (purchaseOrderId: string) =>
    run(() => api.inboundShipments.detach({ purchaseOrderId }), copy.removed)

  // Render logic
  const onIt = new Set(orders.map((o) => o.id))
  const addable = results.filter((r) => !onIt.has(r.id) && r.status !== 'cancelled')

  return (
    <DataCard title={copy.heading} count={orders.length} flush>
      <div className="flex items-start gap-2 px-5 pb-4">
        <RecordCombobox
          className="min-w-0 flex-1"
          list="popover"
          open={focused}
          onOpenChange={setFocused}
          placeholder={copy.search}
          disabled={busy}
          query={search}
          onQueryChange={setSearch}
          items={addable}
          itemKey={(r) => r.id}
          onPick={(r) => handleAdd(r.id)}
          renderItem={(r) => (
            <>
              <span className="text-body-strong">{copy.number(r.number)}</span>
              <span className="min-w-0 flex-1 truncate text-body">{r.supplierName}</span>
              {r.inboundShipmentId ? (
                <span className="text-caption text-muted-foreground">{copy.elsewhere}</span>
              ) : null}
              <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </>
          )}
        />
        <Button variant="outline" disabled={busy} onClick={() => setBrowsing(true)}>
          {copy.browse}
        </Button>
      </div>
      {orders.length === 0 ? (
        <EmptyState
          variant="plain"
          size="md"
          className="border-line border-t px-5"
          body={copy.empty}
        />
      ) : (
        <ul className="flex flex-col border-line border-t">
          {orders.map((o) => (
            <li
              key={o.id}
              className="flex items-center gap-3 border-line border-b px-5 py-3 last:border-b-0"
            >
              <Link
                href={routes.stock.purchaseOrder(o.id)}
                className="text-body-strong hover:underline"
              >
                {copy.number(o.number)}
              </Link>
              <span className="min-w-0 flex-1 truncate text-body">{o.supplierName}</span>
              <span className="text-caption text-muted-foreground tabular-nums">
                {copy.units(o.units)}
              </span>
              <StatusLabel kind="purchaseOrder" value={o.status} />
              <Button
                variant="outline"
                size="icon"
                aria-label={copy.remove}
                title={copy.remove}
                disabled={busy}
                onClick={() => handleRemove(o.id)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ShipmentOrdersBrowseDialog
        open={browsing}
        onOpenChange={setBrowsing}
        shipmentId={shipmentId}
        onAdd={handleAddMany}
      />
    </DataCard>
  )
}
