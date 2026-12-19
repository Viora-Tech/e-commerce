import { useLocalSearchParams, useRouter } from 'expo-router'
import { Lock, PackageCheck } from 'lucide-react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PackScan from '@/components/pack-scan'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import { serialsHi } from '@/data/hi/serials'
import { shipHi } from '@/data/hi/ship'
import { serialsCopy } from '@/data/serials'
import { shipCopy } from '@/data/ship'
import { useCan, useMember } from '@/hooks/use-member'
import { usePackingSerials } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** Scan the units of one parcel: `/pack/<order>?parcel=<parcel>`, opened from Create shipment. */
export default function PackScreen() {
  // Hooks
  const { id, parcel } = useLocalSearchParams<{ id: string; parcel?: string }>()
  const { pack: copy } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const { blocked } = useCopy(shipCopy, shipHi)
  const member = useMember()
  const can = useCan()
  const packing = usePackingSerials(id, parcel || null, can('orders.fulfil'))

  // Render logic
  const allowed = can('orders.fulfil')
  const found = packing.data
  const items = found?.items.filter((i) => i.toScan > 0) ?? []

  return allowed && found && items.length > 0 ? (
    <PackScan order={found.order} items={items} parcelId={parcel || null} />
  ) : (
    <Screen withTabBar={false} header={<PageHeader back title={copy.title} />}>
      {member.data && !allowed ? (
        <EmptyCard icon={Lock} title={blocked.noPermission} />
      ) : member.isError || packing.isError ? (
        <ErrorCard
          message={errorMessage(member.error ?? packing.error)}
          onRetry={() => (member.isError ? member : packing).refetch()}
        />
      ) : found ? (
        <EmptyCard
          icon={PackageCheck}
          title={copy.allDone}
          action={{ label: copy.back, onPress: () => router.back() }}
        />
      ) : (
        <SkeletonRows rows={2} />
      )}
    </Screen>
  )
}
