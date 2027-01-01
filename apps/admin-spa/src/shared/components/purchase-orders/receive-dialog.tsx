'use client'

import { remainingOf, weightedAverageCost } from '@commerce/core/inventory'
import { SERIAL_NUMBERS_MAX } from '@commerce/core/serials'
import { PackageCheck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { useState } from 'react'
import { toast } from 'sonner'
import { variantLabel } from '@/components/inventory/variant-picker'
import { updatePastOrders } from '@/components/landed-cost/past-order-costs'
import PastOrdersField from '@/components/landed-cost/past-orders-field'
import type { CostPreview, PreviewLine } from '@/components/landed-cost/types'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import RefusedSerials from '@/components/serials/refused-serials'
import { serialsIn } from '@/components/serials/serial-list-field'
import StickersDialog from '@/components/serials/stickers-dialog'
import { purchaseOrderFormContent, purchaseOrdersContent } from '@/data/inventory'
import { pastOrderCostsContent } from '@/data/purchasing'
import { receiveSerialsContent } from '@/data/serials-flows'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { type LoadedPurchaseOrder, toCount } from './form-state'
import LineSerialsDialog from './line-serials-dialog'
import ReceiveSerialLines from './receive-serial-lines'
import ReceiveTable, { type ReceiveCounts } from './receive-table'
import { useReceivingNumbers } from './use-receiving-numbers'

type ReceiveDialogProps = {
  po: LoadedPurchaseOrder
  costs: CostPreview | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onReceived: () => void
}

/** Received, with some serials the API did not take: they stay on screen with the reason. */
type After = { units: number; refused: { serial: string; message: string }[] }

const outstandingLines = (po: LoadedPurchaseOrder) => po.lines.filter((l) => remainingOf(l) > 0)
const tracksSerials = (po: LoadedPurchaseOrder) => outstandingLines(po).some((l) => l.trackSerials)

/** The variant's cost if `accepted` units land at this line's landed cost; null for none. */
function costAfter(preview: PreviewLine | undefined, accepted: number): number | null {
  if (!preview || accepted <= 0) return null
  return weightedAverageCost({
    onHandBefore: preview.onHand,
    costBefore: preview.currentCostPaise,
    receivedQty: accepted,
    landedUnitPaise: preview.landedUnitPaise,
  })
}

/**
 * Partial receipt: accepted and rejected units per outstanding line. Accepted units go on hand
 * at the destination at their landed cost, and the dialog shows what the product's cost
 * becomes; rejected units only stop being incoming. A product that tracks serials takes one
 * serial per accepted unit; missing ones never hold up the stock.
 */
export default function ReceiveDialog({
  po,
  costs,
  open,
  onOpenChange,
  onReceived,
}: ReceiveDialogProps) {
  // Hooks
  const { receiving: copy } = useCopy(purchaseOrderFormContent)
  const fmt = useFormat()
  const [counts, setCounts] = useState<ReceiveCounts>({})
  const words = useCopy(receiveSerialsContent)
  const list = useCopy(purchaseOrdersContent)
  /* The scanned serials per line, as typed. */
  const [serials, setSerials] = useState<Record<string, string>>({})
  const [scanning, setScanning] = useState<string | null>(null)
  /* The line whose stickers are open: `again` prints the numbers it has. */
  const [stickers, setStickers] = useState<{ lineId: string; again?: string[] } | null>(null)
  const numbers = useReceivingNumbers(po.id, open && tracksSerials(po))
  const [after, setAfter] = useState<After | null>(null)
  const pastCopy = useCopy(pastOrderCostsContent)
  const [busy, setBusy] = useState(false)
  const [pastOrders, setPastOrders] = useState(false)

  // Helpers
  const countOf = (lineId: string) => ({
    accepted: toCount(counts[lineId]?.accepted ?? ''),
    rejected: toCount(counts[lineId]?.rejected ?? ''),
  })

  const serialsOf = (lineId: string) => serialsIn(serials[lineId] ?? '').serials

  /** Accepted units of a line with neither a scanned serial nor a made number. */
  const unnumbered = (lineId: string) => {
    const scanned = serialsOf(lineId)
    return countOf(lineId).accepted - scanned.length - numbers.madeOf(lineId, scanned).length
  }

  const setCount = (lineId: string, key: 'accepted' | 'rejected', value: string) =>
    setCounts({
      ...counts,
      [lineId]: { accepted: '', rejected: '', ...counts[lineId], [key]: value },
    })

  const costNote = (lineId: string) => {
    const line = costs?.lines.find((l) => l.lineId === lineId)
    const next = costAfter(line, countOf(lineId).accepted)
    if (next === null) return null
    const before = line?.onHand && line.onHand > 0 ? line.currentCostPaise : null
    return before === null
      ? copy.costNew(fmt.money(next))
      : copy.costChange(fmt.money(before), fmt.money(next))
  }

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    onOpenChange(next)
    if (next || !after) return
    setAfter(null)
    onReceived()
  }

  const handleAll = () =>
    setCounts(
      Object.fromEntries(
        outstandingLines(po).map((l) => [l.id, { accepted: String(remainingOf(l)), rejected: '' }]),
      ),
    )

  const handleStickers = (lineId: string, again: boolean) =>
    setStickers(
      again
        ? // One sheet holds as many as one go makes.
          { lineId, again: numbers.madeOf(lineId, serialsOf(lineId)).slice(-SERIAL_NUMBERS_MAX) }
        : { lineId },
    )

  const handleReceive = async () => {
    const lines = outstandingLines(po)
    if (lines.some((l) => countOf(l.id).accepted + countOf(l.id).rejected > remainingOf(l))) {
      toast.error(copy.tooMany)
      return
    }
    const over = lines.find((l) => serialsOf(l.id).length > countOf(l.id).accepted)
    if (over) {
      toast.error(words.tooManyFor(variantLabel(over)))
      return
    }
    const receipts = lines
      .map((l) => {
        const scanned = serialsOf(l.id)
        // Numbers made for units that did not come stay on the line for the next delivery.
        const made = numbers.madeOf(l.id, scanned).slice(0, countOf(l.id).accepted - scanned.length)
        const all = [...scanned, ...made]
        return {
          lineId: l.id,
          ...countOf(l.id),
          ...(all.length > 0 ? { serials: all } : {}),
        }
      })
      .filter((r) => r.accepted + r.rejected > 0)
    if (receipts.length === 0) {
      toast.error(copy.nothing)
      return
    }
    setBusy(true)
    try {
      const result = await api.purchaseOrders.receive({ id: po.id, receipts })
      toast.success(
        result.rejected > 0
          ? copy.doneRejected(result.units, result.rejected)
          : copy.done(result.units),
        // Pre-orders waiting for this stock: the available count already allows for them.
        result.promised > 0
          ? { description: copy.promised(result.promised, result.units - result.promised) }
          : undefined,
      )
      if (pastOrders) await updatePastOrders({ purchaseOrderId: po.id }, pastCopy)
      setCounts({})
      setSerials({})
      setPastOrders(false)
      const refused = result.serials.refused
      if (refused.length > 0) {
        setAfter({ units: result.units, refused })
        return
      }
      onOpenChange(false)
      onReceived()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const outstanding = outstandingLines(po)
  // Only an order with a product that tracks serials shows the serial rows.
  const tracks = tracksSerials(po)
  const line = outstanding.find((l) => l.id === scanning)
  const sticking = outstanding.find((l) => l.id === stickers?.lineId)
  const lines = { lines: outstanding, counts, onCount: setCount, costNote }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent busy={busy} dirty={outstanding.some((l) => serialsOf(l.id).length > 0)}>
        {after ? (
          <>
            <DialogHeader>
              <DialogTitle>{words.after.title(after.units)}</DialogTitle>
              <DialogDescription>{words.after.body}</DialogDescription>
            </DialogHeader>
            <RefusedSerials refused={after.refused} />
            <DialogFooter>
              <Button onClick={() => handleOpenChange(false)}>{words.after.close}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{copy.title}</DialogTitle>
              <DialogDescription>{tracks ? words.body : copy.body}</DialogDescription>
            </DialogHeader>
            {tracks ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-body text-muted-foreground">
                    {[list.number(po.number), po.supplierName].filter(Boolean).join(' · ')}
                  </span>
                  <Button variant="ghost" size="sm" onClick={handleAll}>
                    {copy.all}
                  </Button>
                </div>
                <ReceiveSerialLines
                  {...lines}
                  serials={serials}
                  onAddSerials={setScanning}
                  numbers={numbers}
                  onStickers={handleStickers}
                />
              </>
            ) : (
              <ReceiveTable {...lines} />
            )}
            <PastOrdersField
              id="po-receive-past"
              checked={pastOrders}
              onCheckedChange={setPastOrders}
            />
            <DialogFooter>
              {tracks ? null : (
                <Button variant="ghost" className="mr-auto" onClick={handleAll}>
                  {copy.all}
                </Button>
              )}
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {copy.cancel}
              </Button>
              <Button loading={busy} onClick={handleReceive} disabled={busy || numbers.loading}>
                <PackageCheck aria-hidden="true" />
                {copy.confirm}
              </Button>
            </DialogFooter>
          </>
        )}
        {line ? (
          <LineSerialsDialog
            name={variantLabel(line)}
            accepted={countOf(line.id).accepted}
            value={serials[line.id] ?? ''}
            onSave={(value) => setSerials({ ...serials, [line.id]: value })}
            onClose={() => setScanning(null)}
            onMake={
              unnumbered(line.id) > 0
                ? () => {
                    setScanning(null)
                    setStickers({ lineId: line.id })
                  }
                : undefined
            }
          />
        ) : null}
        {sticking?.variantId ? (
          <StickersDialog
            product={{
              variantId: sticking.variantId,
              title: sticking.productTitle,
              variantTitle: sticking.variantTitle,
            }}
            max={unnumbered(sticking.id)}
            lineId={sticking.id}
            made={stickers?.again}
            onMade={(made) => numbers.add(sticking.id, made)}
            onClose={() => setStickers(null)}
            onScan={() => {
              setStickers(null)
              setScanning(sticking.id)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
