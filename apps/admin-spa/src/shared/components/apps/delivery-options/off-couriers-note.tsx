'use client'

import { InfoIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import { courierSwitchContent } from '@/data/courier-switch'
import { useCopy } from '@/hooks/use-copy'
import type { OffApp } from './off-couriers'

type OffCouriersNoteProps = {
  offApps: readonly OffApp[]
}

/** "Delhivery is off, so checkout doesn't ask it for prices." Nothing while every courier is on. */
export default function OffCouriersNote({ offApps }: OffCouriersNoteProps) {
  // Hooks
  const copy = useCopy(courierSwitchContent)

  // Early returns
  if (offApps.length === 0) return null

  // Render logic
  return (
    <Alert role="status">
      <InfoIcon />
      <AlertDescription>
        {copy.offNote(offApps.map((a) => a.label).join(', '), offApps.length > 1)}
      </AlertDescription>
    </Alert>
  )
}
