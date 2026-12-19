import { useRouter } from 'expo-router'
import { PackageCheck } from 'lucide-react-native'
import { Text, View } from 'react-native'
import Divider from '@/components/divider'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import PillButton from '@/components/pill-button'
import PressScale from '@/components/press-scale'
import Screen from '@/components/screen'
import SerialAccess from '@/components/serial-access'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import StatusChip from '@/components/status-chip'
import TrayCard from '@/components/tray-card'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCanAddSerials, usePurchaseOrders } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, shortDate } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'

/** Purchase orders that can be received: on their way, or here in part. */
export default function PurchaseOrdersScreen() {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const allowed = useCanAddSerials()
  const orders = usePurchaseOrders(allowed)

  // Render logic
  const { orders: copy } = all
  const rows = orders.data?.pages.flatMap((p) => p.rows) ?? []

  return (
    <Screen
      withTabBar={false}
      header={<PageHeader back eyebrow={copy.eyebrow} title={copy.title} />}
      refreshing={orders.isRefetching}
      onRefresh={() => orders.refetch()}
    >
      {!allowed ? (
        <SerialAccess write />
      ) : orders.isPending ? (
        <SkeletonRows rows={4} />
      ) : orders.isError ? (
        <ErrorCard message={errorMessage(orders.error)} onRetry={() => orders.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyCard icon={PackageCheck} title={copy.empty} body={copy.emptyBody} />
      ) : (
        <TrayCard inset="list">
          {rows.map((po, i) => (
            <StaggerItem key={po.id} index={i}>
              {i > 0 ? <Divider /> : null}
              <PressScale
                scale={CARD_PRESS_SCALE}
                accessibilityRole="button"
                onPress={() =>
                  router.push({ pathname: '/purchase-order/[id]', params: { id: po.id } })
                }
                className="flex-row items-center gap-3 rounded-field p-3 active:bg-chip"
              >
                <View className="min-w-0 flex-1 gap-1">
                  <Text numberOfLines={1} className="font-body-semibold text-row text-ink">
                    {[fill(all.purchaseOrder, { n: po.number }), po.supplierName]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                  <Text numberOfLines={1} className="font-body text-small text-muted">
                    {[
                      po.locationName,
                      po.expectedAt
                        ? fill(copy.expected, { date: shortDate(po.expectedAt) })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <StatusChip
                  tone={po.status === 'partially_received' ? 'warn' : 'info'}
                  label={fill(copy.units, { n: count(po.receivedUnits), total: count(po.units) })}
                />
              </PressScale>
            </StaggerItem>
          ))}
        </TrayCard>
      )}
      {orders.hasNextPage ? (
        <PillButton
          label={all.more}
          tone="light"
          busy={orders.isFetchingNextPage}
          onPress={() => orders.fetchNextPage()}
        />
      ) : null}
    </Screen>
  )
}
