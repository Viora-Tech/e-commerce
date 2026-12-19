import { useLocalSearchParams } from 'expo-router'
import { PackageX } from 'lucide-react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SerialAccess from '@/components/serial-access'
import ShelfScan from '@/components/shelf-scan'
import SkeletonRows from '@/components/skeleton-rows'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCanAddSerials, useTrackedVariants } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** Scan stock you already have, for one variant: `/serial-add/<variant>`. */
export default function SerialAddScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const { shelf: copy } = useCopy(serialsCopy, serialsHi)
  const allowed = useCanAddSerials()
  const tracked = useTrackedVariants(allowed)

  // Render logic
  const item = tracked.data?.find((t) => t.variantId === id)

  return allowed && item ? (
    <ShelfScan item={item} />
  ) : (
    <Screen
      withTabBar={false}
      header={<PageHeader back eyebrow={copy.eyebrow} title={copy.title} />}
    >
      {!allowed ? (
        <SerialAccess write />
      ) : tracked.isError ? (
        <ErrorCard message={errorMessage(tracked.error)} onRetry={() => tracked.refetch()} />
      ) : tracked.isPending ? (
        <SkeletonRows rows={2} />
      ) : (
        <EmptyCard icon={PackageX} title={copy.gone} />
      )}
    </Screen>
  )
}
