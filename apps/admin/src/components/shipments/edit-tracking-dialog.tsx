'use client'

import {
  awbFromTrackingUrl,
  isTrackingLink,
  resolveTracking,
} from '@commerce/core/tracking-numbers'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { FieldError } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { typingLink } from '@/components/orders/tracking-fields'
import { editTrackingContent } from '@/data/shipping'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

type EditTrackingDialogProps = {
  /** The shipment to edit; null keeps the dialog closed. */
  shipment: {
    id: string
    waybill: string
    carrier: string | null
    trackingUrl: string | null
    /** False for a shipment a courier app booked: the dialog says why its AWB would change. */
    enteredByHand?: boolean | undefined
    providerLabel?: string | undefined
  } | null
  onClose: () => void
  onSaved: () => void
}

/**
 * "Edit tracking": the tracking number, the courier and the tracking link, on a shipment entered
 * by hand or one a courier app booked whose AWB the courier changed (#2503, 28 Nov 2026). Saving
 * tells the customer the new details (Shipping update) when they had the shipped message.
 */
export default function EditTrackingDialog({
  shipment,
  onClose,
  onSaved,
}: EditTrackingDialogProps) {
  // Hooks
  const copy = useCopy(editTrackingContent)
  const [waybill, setWaybill] = useState('')
  const [courier, setCourier] = useState('')
  const [trackingUrl, setTrackingUrl] = useState('')
  /** The link last pasted as the number, so a second paste replaces it. */
  const [pastedUrl, setPastedUrl] = useState('')
  const [saving, setSaving] = useState(false)

  // Each opening starts from the shipment's saved details.
  useEffect(() => {
    if (!shipment) return
    setWaybill(shipment.waybill)
    setCourier(shipment.carrier ?? '')
    setTrackingUrl(shipment.trackingUrl ?? '')
    setPastedUrl('')
  }, [shipment])

  // Helpers
  /* A link pasted as the number (#2614): its AWB here and the link in its own box, unless the
     merchant already put another link there. The saved one is the old number's, so it goes. */
  const readPastedLink = (text: string) => {
    const r = resolveTracking({ trackingNumber: text })
    setWaybill(r.unreadableLink ? text : r.waybill)
    if (!r.trackingUrl) return
    if (['', shipment?.trackingUrl ?? '', pastedUrl].includes(trackingUrl.trim())) {
      setTrackingUrl(r.trackingUrl)
      setPastedUrl(r.trackingUrl)
    }
    if (!courier.trim() && r.courier) setCourier(r.courier)
  }

  // Event handlers
  const handleNumber = (next: string) => {
    if (isTrackingLink(next) && !typingLink(waybill, next)) readPastedLink(next)
    else setWaybill(next)
  }

  const handleNumberBlur = () => {
    if (isTrackingLink(waybill)) readPastedLink(waybill)
  }

  const handleSave = async () => {
    if (!shipment) return
    setSaving(true)
    try {
      await api.shipments.updateTracking({
        shipmentId: shipment.id,
        waybill: waybill.trim(),
        courier: courier.trim(),
        trackingUrl: trackingUrl.trim(),
      })
      toast.success(copy.saved)
      onSaved()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // A link pasted with the number box empty: the number is read from the link (#2488).
  const handleLink = (next: string) => {
    setTrackingUrl(next)
    if (waybill.trim()) return
    const awb = awbFromTrackingUrl(next)
    if (awb) setWaybill(awb)
  }

  // Render logic
  const linkWithoutNumber = !waybill.trim() && trackingUrl.trim().length > 0
  const { unreadableLink } = resolveTracking({ trackingNumber: waybill })
  const canSave = !saving && waybill.trim().length > 0 && !unreadableLink
  const body =
    shipment?.enteredByHand === false && shipment.providerLabel
      ? copy.courierBody(shipment.providerLabel)
      : copy.body

  return (
    <Dialog open={shipment !== null} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent busy={saving}>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-tracking-waybill">{copy.waybill}</Label>
            <Input
              id="edit-tracking-waybill"
              className="font-mono"
              value={waybill}
              maxLength={500}
              aria-invalid={unreadableLink || undefined}
              onChange={(e) => handleNumber(e.target.value)}
              onBlur={handleNumberBlur}
            />
            {unreadableLink ? <FieldError>{copy.linkNoNumber}</FieldError> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-tracking-courier">{copy.courier}</Label>
            <Input
              id="edit-tracking-courier"
              value={courier}
              maxLength={80}
              placeholder={copy.courierPlaceholder}
              onChange={(e) => setCourier(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-tracking-url">{copy.trackingUrl}</Label>
            <Input
              id="edit-tracking-url"
              type="url"
              value={trackingUrl}
              maxLength={500}
              placeholder={copy.trackingUrlPlaceholder}
              onChange={(e) => handleLink(e.target.value)}
            />
            {linkWithoutNumber ? (
              <p className="text-caption text-muted-foreground">{copy.linkNeedsNumber}</p>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {copy.cancel}
          </Button>
          <Button loading={saving} onClick={handleSave} disabled={!canSave}>
            {copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
