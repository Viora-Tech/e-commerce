'use client'

import { Pencil, Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import StatusChip from '@/components/layout/status-chip'
import { chargesContent, pastOrderCostsContent, warningText } from '@/data/purchasing'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatMinor } from '@/lib/money'
import ChargeDialog from './charge-dialog'
import { updatePastOrders } from './past-order-costs'
import PastOrdersField from './past-orders-field'
import type { ChargeOwner, CostPreview, PreviewCharge } from './types'

type ChargesCardProps = {
  /** Null until the order or shipment is saved. */
  costs: CostPreview | null
  owner: ChargeOwner | null
  /** Charges can be added and changed (not on a cancelled order). */
  editable: boolean
  /** On a purchase order: the shipment it is on, whose shared charges show read-only. */
  shipmentNumber?: number | null
  onChanged: () => void
}

type Editing = { charge: PreviewCharge | null } | null

function ownedBy(charge: PreviewCharge, owner: ChargeOwner): boolean {
  return 'purchaseOrderId' in owner
    ? charge.purchaseOrderId === owner.purchaseOrderId
    : charge.inboundShipmentId === owner.inboundShipmentId && charge.purchaseOrderId === null
}

/** Freight, duty, clearing and bank charges with their split; a late bill revalues stock. */
export default function ChargesCard({
  costs,
  owner,
  editable,
  shipmentNumber,
  onChanged,
}: ChargesCardProps) {
  // Hooks
  const copy = useCopy(chargesContent)
  const fmt = useFormat()
  const [editing, setEditing] = useState<Editing>(null)
  const pastCopy = useCopy(pastOrderCostsContent)
  const [removing, setRemoving] = useState<string | null>(null)
  const [pastOrders, setPastOrders] = useState(false)

  // Event handlers
  const handleRemove = async () => {
    if (!removing) return
    try {
      await api.purchaseCharges.remove({ id: removing })
      toast.success(copy.removed)
      if (pastOrders && owner) await updatePastOrders(owner, pastCopy)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setRemoving(null)
      setPastOrders(false)
    }
  }

  // Render logic
  const forShipment = owner !== null && 'inboundShipmentId' in owner
  const all = costs?.charges ?? []
  const shown = owner
    ? all.filter((c) => ownedBy(c, owner) || (!forShipment && c.purchaseOrderId === null))
    : []
  const shownIds = new Set(shown.map((c) => c.id))
  const warnings = (costs?.warnings ?? []).filter((w) => shownIds.has(w.chargeId))
  // Free samples and unpaid replacements never take a share, so they are never offered.
  const lines = (costs?.lines ?? []).filter(
    (l) =>
      !l.free &&
      (!owner || !('purchaseOrderId' in owner) || l.purchaseOrderId === owner.purchaseOrderId),
  )

  return (
    <DataCard
      title={forShipment ? copy.shipmentHeading : copy.heading}
      subtitle={copy.summary}
      action={
        owner && editable ? (
          <Button variant="outline" onClick={() => setEditing({ charge: null })}>
            <Plus aria-hidden="true" />
            {copy.add}
          </Button>
        ) : null
      }
      flush
    >
      {!owner ? (
        <EmptyState
          variant="plain"
          size="md"
          className="border-line border-t px-5"
          body={copy.saveFirst}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          variant="plain"
          size="md"
          className="border-line border-t px-5"
          body={copy.empty}
        />
      ) : (
        <ul className="flex flex-col border-line border-t">
          {shown.map((c) => (
            <li
              key={c.id}
              className="flex items-start gap-3 border-line border-b px-5 py-3 last:border-b-0"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-body">{copy.kinds[c.kind]}</span>
                <span className="text-caption text-muted-foreground">
                  {[
                    copy.methods[c.appliedMethod],
                    c.payee,
                    c.note,
                    !ownedBy(c, owner) && shipmentNumber ? copy.fromShipment(shipmentNumber) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </span>
              <span className="flex flex-col items-end gap-1 text-right">
                <span className="text-body tabular-nums">
                  {formatMinor(c.amountMinor, c.currency)}
                </span>
                {c.currency === 'INR' ? null : (
                  <span className="text-caption text-muted-foreground tabular-nums">
                    = {fmt.money(c.amountPaise)}
                  </span>
                )}
                {c.gstPaise > 0 ? (
                  <span className="text-caption text-muted-foreground tabular-nums">
                    {copy.gst(fmt.money(c.gstPaise))}
                  </span>
                ) : null}
                <StatusChip tone={c.recoverable ? 'info' : 'neutral'}>
                  {c.recoverable ? copy.notInCost : copy.inCost}
                </StatusChip>
              </span>
              {editable && ownedBy(c, owner) ? (
                <span className="flex gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={copy.edit}
                    title={copy.edit}
                    onClick={() => setEditing({ charge: c })}
                  >
                    <Pencil aria-hidden="true" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    aria-label={copy.remove}
                    title={copy.remove}
                    onClick={() => setRemoving(c.id)}
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 ? (
        <ul className="flex flex-col gap-1 border-line border-t bg-warning-soft px-5 py-3 text-caption text-warning">
          {warnings.map((w) => (
            <li key={`${w.code}-${w.chargeId}`}>
              {copy.kinds[all.find((c) => c.id === w.chargeId)?.kind ?? 'other']}:{' '}
              {warningText(copy, w)}
            </li>
          ))}
        </ul>
      ) : null}
      {owner && editing ? (
        <ChargeDialog
          owner={owner}
          charge={editing.charge}
          lines={lines}
          onOpenChange={(open) => !open && setEditing(null)}
          onSaved={onChanged}
        />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={copy.confirmRemove.title}
        body={copy.confirmRemove.body}
        confirmLabel={copy.confirmRemove.confirm}
        cancelLabel={copy.confirmRemove.cancel}
        onConfirm={handleRemove}
      >
        <PastOrdersField
          id="charge-remove-past"
          checked={pastOrders}
          onCheckedChange={setPastOrders}
        />
      </ConfirmDialog>
    </DataCard>
  )
}
