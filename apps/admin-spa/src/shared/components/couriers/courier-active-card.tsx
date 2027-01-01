'use client'

import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import { courierSwitchContent } from '@/data/courier-switch'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import CourierSwitch from './courier-switch'

type CourierActiveCardProps = {
  providerId: string
}

/**
 * "New orders" on a courier app's own page: Active or Off, what that means, and the switch.
 * Nothing until the courier is connected (there is nothing to switch) or when the read fails.
 */
export default function CourierActiveCard({ providerId }: CourierActiveCardProps) {
  // Hooks
  const copy = useCopy(courierSwitchContent)
  const { data, retry } = useLoad(() => api.store.courierStates())

  // Early returns
  const courier = data?.find((c) => c.id === providerId)
  if (!courier) return null

  // Render logic
  return (
    <DataCard
      title={
        <span className="inline-flex items-center gap-2">
          {copy.title}
          <StatusChip tone={courier.active ? 'success' : 'neutral'}>
            {courier.active ? copy.on : copy.off}
          </StatusChip>
        </span>
      }
    >
      <div className="flex items-start justify-between gap-4">
        <p className="text-body text-muted-foreground">
          {courier.active ? copy.onHelp : copy.offHelp}
        </p>
        <CourierSwitch courier={courier} onChanged={retry} />
      </div>
    </DataCard>
  )
}
