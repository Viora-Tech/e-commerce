'use client'

import type { ShipmentTab } from '@commerce/core/shipment-tabs'
import { Printer, RotateCcw, Truck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import { createShipmentContent } from '@/data/create-shipment'
import { manifestSheetContent } from '@/data/manifest-sheet'
import { shipmentActionsContent, shipmentsContent } from '@/data/shipments'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { splitCourierPickups } from './courier-pickup'
import { pickupRefusal, startingPickupPlan } from './create-shipment/pickup-plan'
import { toastPickupRefusal } from './create-shipment/pickup-refusal-toast'
import LabelPaperSelect from './label-paper-select'
import PickupFields, { type PickupValue } from './pickup-fields'
import { useLabelSheet } from './use-label-sheet'
import { useManifestSheet } from './use-manifest-sheet'

type ShipmentsBulkActionsProps = {
  /** Selected shipment ids (never "To book" orders: that tab books them instead). */
  ids: string[]
  tab: Exclude<ShipmentTab, 'toBook'>
  /** After a pickup or a cancelled pickup: clear the selection and read the rows again. */
  onDone: () => void
  /**
   * Shipment id → courier name, for parcels whose courier schedules its own pickup at booking
   * (RapidShyp): left out of Create pickup and Cancel pickup (owner, 23 Nov 2026).
   */
  courierPickups?: Readonly<Record<string, string>>
}

type Dialog = 'pickup' | 'cancelPickup' | null

/**
 * The selection bar on the booked tabs: print the selected labels as one file on the paper
 * picked, and while parcels wait for the courier (Booked), schedule their pickup (which also
 * makes its manifest). In To be picked up, Print manifest prints the ticked parcels' manifest for
 * the pickup executive to sign, and Cancel pickup sends them back to Booked. Both ask first.
 * Parcels whose courier set its own pickup at booking are left out of both, with a line why.
 */
export default function ShipmentsBulkActions({
  ids: ticked,
  tab,
  onDone,
  courierPickups = {},
}: ShipmentsBulkActionsProps) {
  // Hooks
  const copy = useCopy(shipmentsContent)
  const actions = useCopy(shipmentActionsContent)
  const manifestCopy = useCopy(manifestSheetContent)
  const pickupCopy = useCopy(createShipmentContent.pickupDrawer)
  const sheet = useLabelSheet()
  const manifest = useManifestSheet()
  const [dialog, setDialog] = useState<Dialog>(null)
  // Starts on a day (today, or tomorrow from noon), so the request can go straight away.
  const [pickup, setPickup] = useState<PickupValue>(() => ({
    date: startingPickupPlan().date,
    timeFrom: '14:00',
    timeTo: '',
    joinPickupId: null,
  }))

  // Helpers
  // Parcels whose courier set its own pickup at booking never join or leave a pickup here.
  const movable = () => splitCourierPickups(ticked, courierPickups).movable
  const fail = (err: unknown) => {
    toast.error(errorText(err, actions.failed))
    throw err
  }

  // Event handlers
  const handlePickup = async () => {
    const ids = movable()
    let pickups: Awaited<ReturnType<typeof api.shipments.schedulePickup>>
    try {
      // One step (owner, 10 Nov 2026): the courier's pickup request, then its manifest; the
      // labels move to To be picked up.
      pickups = await api.shipments.schedulePickup({
        shipmentIds: ids,
        date: pickup.date,
        timeFrom: pickup.timeFrom.trim(),
        timeTo: pickup.timeTo.trim() || undefined,
        joinPickupId: pickup.joinPickupId ?? undefined,
      })
      for (const made of pickups) {
        if (made.status === 'failed') continue
        await api.shipments.createManifest({ pickupId: made.id }).catch(() => undefined)
      }
    } catch (err) {
      return fail(err)
    }
    /* A courier's refusal is recorded as a failed pickup, not thrown: say so in its words and
       keep the dialog open. Parcels another courier or place took have moved on, so re-read. */
    const refused = pickupRefusal(pickups, actions.pickupRefused)
    if (refused) {
      toastPickupRefusal(refused, pickupCopy)
      if (pickups.some((p) => p.status !== 'failed')) onDone()
      throw new Error(refused)
    }
    toast.success(
      pickup.joinPickupId
        ? actions.joinedDone(ids.length)
        : actions.pickupAndManifestDone(ids.length),
    )
    onDone()
  }

  // One at a time: a parcel the courier already collected is refused, the rest still go back.
  const handleCancelPickup = async () => {
    const ids = movable()
    let done = 0
    for (const shipmentId of ids) {
      const ok = await api.orders
        .returnShipmentToBooked({ shipmentId })
        .then(() => true)
        .catch(() => false)
      if (ok) done++
    }
    const failed = ids.length - done
    if (failed === 0) toast.success(actions.cancelPickupDone(done))
    else toast.error(actions.cancelPickupSome(done, failed))
    onDone()
  }

  // Render logic
  const { movable: ids, courier } = splitCourierPickups(ticked, courierPickups)
  const waiting = tab === 'booked' && ids.length > 0
  const skipped = courier
    ? actions.pickupByCourierSkipped(ticked.length - ids.length, courier)
    : null

  return (
    <>
      <LabelPaperSelect value={sheet.format} onChange={sheet.setFormat} size="sm" />
      <Button
        size="sm"
        variant="outline"
        disabled={sheet.printing}
        onClick={() => void sheet.print(ticked)}
      >
        <Printer aria-hidden />
        {copy.printLabels}
      </Button>
      {waiting ? (
        <Button size="sm" variant="outline" onClick={() => setDialog('pickup')}>
          <Truck aria-hidden />
          {actions.schedulePickup}
        </Button>
      ) : null}
      {tab === 'toPickUp' ? (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={manifest.printing}
            onClick={() => void manifest.print({ shipmentIds: ticked })}
          >
            <Printer aria-hidden />
            {manifestCopy.printSelected}
          </Button>
          {ids.length > 0 ? (
            <Button size="sm" variant="outline" onClick={() => setDialog('cancelPickup')}>
              <RotateCcw aria-hidden />
              {actions.cancelPickup}
            </Button>
          ) : null}
        </>
      ) : null}
      <ConfirmDialog
        open={dialog === 'pickup'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={actions.pickupTitle(ids.length)}
        body={actions.pickupBody}
        confirmLabel={pickup.joinPickupId ? actions.addToPickup : copy.pickups.submit}
        tone="default"
        confirmDisabled={!pickup.date || !pickup.timeFrom}
        onConfirm={handlePickup}
      >
        {skipped ? <p className="text-caption text-muted-foreground">{skipped}</p> : null}
        {dialog === 'pickup' ? (
          <PickupFields idPrefix="bulk-pickup" value={pickup} onChange={setPickup} />
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'cancelPickup'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={actions.cancelPickupTitle(ids.length)}
        body={actions.cancelPickupBody}
        confirmLabel={actions.cancelPickup}
        tone="default"
        onConfirm={handleCancelPickup}
      >
        {skipped ? <p className="text-caption text-muted-foreground">{skipped}</p> : null}
      </ConfirmDialog>
    </>
  )
}
