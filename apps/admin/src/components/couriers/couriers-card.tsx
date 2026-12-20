'use client'

import AppLogo from '@/components/apps/app-logo'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import StatusChip from '@/components/layout/status-chip'
import { courierSwitchContent } from '@/data/courier-switch'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { routes } from '@/lib/routes'
import CourierSwitch from './courier-switch'

type CouriersCardProps = {
  /** The ids switched off, after a switch is moved. */
  onChanged: (inactive: string[]) => void
}

/**
 * Settings › Shipping and delivery: every connected courier with its Active/Off switch. Nothing
 * while no courier is connected (the card below says how to connect one).
 */
export default function CouriersCard({ onChanged }: CouriersCardProps) {
  // Hooks
  const copy = useCopy(courierSwitchContent)
  const { data, setData } = useLoad(() => api.store.courierStates())

  // Event handlers
  const handleChanged = async () => {
    const next = await api.store.courierStates().catch(() => null)
    if (!next) return
    setData(next)
    onChanged(next.filter((c) => !c.active).map((c) => c.id))
  }

  // Early returns
  if (!data || data.length === 0) return null

  // Render logic
  return (
    <DataCard title={copy.listTitle}>
      <div className="flex flex-col gap-3">
        <p className="text-body text-muted-foreground">{copy.listIntro}</p>
        <ul className="flex flex-col divide-y divide-hairline">
          {data.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-2.5 last:pb-0">
              <AppLogo id={c.id} icon={null} size={28} />
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <Link
                  href={routes.apps.page(c.id)}
                  className="truncate text-body font-medium text-ink-strong hover:underline"
                >
                  {c.label}
                </Link>
                {c.active ? null : <StatusChip>{copy.off}</StatusChip>}
              </span>
              <CourierSwitch courier={c} onChanged={handleChanged} />
            </li>
          ))}
        </ul>
      </div>
    </DataCard>
  )
}
