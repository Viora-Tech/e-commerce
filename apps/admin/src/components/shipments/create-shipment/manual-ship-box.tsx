'use client'

import { Button } from '@commerce/ui/shadcn/button'
import ChoiceField from '@/components/apps/gst-invoices/choice-field'
import TrackingFields, { type TrackingDraft } from '@/components/orders/tracking-fields'
import { createShipmentContent } from '@/data/create-shipment'
import { useCopy } from '@/hooks/use-copy'
import type { ShipmentDraft } from './flow-state'

type ManualShipBoxProps = {
  /** The shop's courier apps; empty hides the "Booked in which courier app?" picker. */
  couriers: ShipmentDraft['couriers']
  /** The courier app it was booked in, or null for "None: my own courier". */
  panel: string | null
  onPanel: (panel: string | null) => void
  tracking: TrackingDraft
  onTracking: (next: TrackingDraft) => void
  busy: boolean
  onSave: () => void
}

/** "None: my own courier" in the courier app picker (a select item cannot have an empty value). */
const NO_PANEL = 'none'

/**
 * Ship it yourself, under the courier table: a plain box like the insurance row above it
 * (owner, 24 Dec: no green tint), the courier app beside Tracking number and Courier beside
 * Courier name from `md` up, then Save shipment.
 */
export default function ManualShipBox({
  couriers,
  panel,
  onPanel,
  tracking,
  onTracking,
  busy,
  onSave,
}: ManualShipBoxProps) {
  // Hooks
  const content = useCopy(createShipmentContent)

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border px-4 pt-4 pb-3">
      <div className="flex flex-col gap-4">
        <p className="font-medium text-ink-strong">{content.courier.manual}</p>
        <TrackingFields
          value={tracking}
          onChange={onTracking}
          layout="columns"
          courierClassName="bg-input-surface shadow-input"
          lead={
            couriers.length > 0 ? (
              <ChoiceField
                id="panel-courier"
                label={content.courier.panelLabel}
                value={panel ?? NO_PANEL}
                options={[
                  { value: NO_PANEL, label: content.courier.panelNone },
                  ...couriers.map((c) => ({ value: c.id, label: c.label })),
                ]}
                onChange={(v) => onPanel(v === NO_PANEL ? null : v)}
              />
            ) : null
          }
        />
      </div>
      <Button variant="default" className="self-end" loading={busy} onClick={onSave}>
        {content.review.saveManual}
      </Button>
    </div>
  )
}
