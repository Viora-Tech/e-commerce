import { useLocalSearchParams } from 'expo-router'
import { PackageCheck } from 'lucide-react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import ReceiveScan from '@/components/receive-scan'
import Screen from '@/components/screen'
import SerialAccess from '@/components/serial-access'
import SkeletonRows from '@/components/skeleton-rows'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCanAddSerials, usePlaceName, usePurchaseOrder } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** Scan one product of a purchase order into stock: `/receive/<purchase order>?line=<line>`. */
export default function ReceiveScreen() {
  // Hooks
  const { id, line: lineId } = useLocalSearchParams<{ id: string; line: string }>()
  const { receive: copy, order } = useCopy(serialsCopy, serialsHi)
  const allowed = useCanAddSerials()
  const po = usePurchaseOrder(id)
  const location = usePlaceName(po.data?.locationId)

  // Render logic
  const line = po.data?.lines.find((l) => l.id === lineId)

  return allowed && po.data && line ? (
    <ReceiveScan po={po.data} line={line} location={location} />
  ) : (
    <Screen withTabBar={false} header={<PageHeader back title={copy.title} />}>
      {!allowed ? (
        <SerialAccess write />
      ) : po.isError ? (
        <ErrorCard message={errorMessage(po.error)} onRetry={() => po.refetch()} />
      ) : po.data ? (
        <EmptyCard icon={PackageCheck} title={order.closed} />
      ) : (
        <SkeletonRows rows={2} />
      )}
    </Screen>
  )
}
