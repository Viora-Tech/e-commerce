import { useRouter } from 'expo-router'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import type { PackSerials } from '@/hooks/use-pack-serials'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import ErrorCard from './error-card'
import PackItems from './pack-items'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type PackSerialsCardProps = { serials: PackSerials; orderId: string; parcelId: string | null }

/** On Create shipment, only for items that take a serial: scan the units, or leave it and book. */
export default function PackSerialsCard({ serials, orderId, parcelId }: PackSerialsCardProps) {
  // Hooks
  const { pack } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()

  // Event handlers
  const handleScan = () => {
    router.push({ pathname: '/pack/[id]', params: { id: orderId, parcel: parcelId ?? '' } })
  }

  // Early returns
  const { card: copy } = pack
  if (serials.failed) return <ErrorCard message={copy.loadFailed} onRetry={serials.retry} />
  if (serials.items.length === 0) return null

  // Render logic
  const { left } = serials

  return (
    <TrayCard
      edge={left === 0 ? copy.done : `${copy.title} · ${fill(copy.left, { n: count(left) })}`}
      gapClass="gap-4"
    >
      <PackItems items={serials.items} picks={serials.picks} id={serials.id} />
      {left > 0 ? (
        <PillButton
          label={left === 1 ? copy.scan : copy.scanMany}
          tone="strong"
          arrow
          haptic
          onPress={handleScan}
        />
      ) : null}
    </TrayCard>
  )
}
