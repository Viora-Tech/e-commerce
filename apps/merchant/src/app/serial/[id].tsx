import { useLocalSearchParams } from 'expo-router'
import { SearchX } from 'lucide-react-native'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SerialAccess from '@/components/serial-access'
import SerialUnitHero from '@/components/serial-unit-hero'
import SerialUnitLife from '@/components/serial-unit-life'
import SerialUnitProduct from '@/components/serial-unit-product'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCan } from '@/hooks/use-member'
import { useSerialUnit } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'

/** One unit (Figma 1376:9655): who has it, its warranty, where it came from and its whole life. */
export default function SerialUnitScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const { unit: copy } = useCopy(serialsCopy, serialsHi)
  const can = useCan()
  const found = useSerialUnit(id, can('inventory.read'))

  // Render logic
  const unit = found.data
  const gone = (found.error as { code?: unknown } | null)?.code === 'NOT_FOUND'

  return (
    <Screen
      withTabBar={false}
      header={<PageHeader back eyebrow={copy.eyebrow} title={unit?.serial ?? ''} />}
      refreshing={found.isRefetching}
      onRefresh={() => found.refetch()}
    >
      {!can('inventory.read') ? (
        <SerialAccess />
      ) : gone ? (
        <EmptyCard icon={SearchX} title={copy.notFound} />
      ) : found.isError ? (
        <ErrorCard message={errorMessage(found.error)} onRetry={() => found.refetch()} />
      ) : !unit ? (
        <SkeletonRows rows={4} />
      ) : (
        <>
          <StaggerItem index={0}>
            <SerialUnitHero unit={unit} />
          </StaggerItem>
          <StaggerItem index={1}>
            <SerialUnitProduct unit={unit} />
          </StaggerItem>
          <StaggerItem index={2}>
            <SerialUnitLife unit={unit} />
          </StaggerItem>
        </>
      )}
    </Screen>
  )
}
