import { useLocalSearchParams, useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import Divider from '@/components/divider'
import ErrorCard from '@/components/error-card'
import PageHeader from '@/components/page-header'
import PurchaseLineRow from '@/components/purchase-line-row'
import Screen from '@/components/screen'
import SerialAccess from '@/components/serial-access'
import SkeletonRows from '@/components/skeleton-rows'
import StaggerItem from '@/components/stagger-item'
import TrayCard from '@/components/tray-card'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCanAddSerials, usePlaceName, usePurchaseOrder } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'

/** The statuses the server receives on (receivePurchaseOrder in packages/core). */
const RECEIVABLE: readonly string[] = ['ordered', 'partially_received']

/** One purchase order as far as receiving needs it: the supplier, the place and its products. */
export default function PurchaseOrderScreen() {
  // Hooks
  const { id } = useLocalSearchParams<{ id: string }>()
  const all = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const allowed = useCanAddSerials()
  const po = usePurchaseOrder(id)
  const location = usePlaceName(po.data?.locationId)

  // Render logic
  const { order: copy } = all
  const p = po.data
  const closed = !!p && !RECEIVABLE.includes(p.status)
  const total = p?.lines.reduce((n, l) => n + l.quantity, 0) ?? 0
  const arrived = p?.lines.reduce((n, l) => n + l.received, 0) ?? 0

  return (
    <Screen
      withTabBar={false}
      header={
        <PageHeader
          back
          eyebrow={copy.eyebrow}
          title={p ? fill(all.purchaseOrder, { n: p.number }) : ''}
        />
      }
      refreshing={po.isRefetching}
      onRefresh={() => po.refetch()}
    >
      {!allowed ? (
        <SerialAccess write />
      ) : po.isError ? (
        <ErrorCard message={errorMessage(po.error)} onRetry={() => po.refetch()} />
      ) : !p ? (
        <SkeletonRows rows={4} />
      ) : (
        <>
          <StaggerItem index={0}>
            <TrayCard gapClass="gap-1">
              <Text className="font-body-semibold text-lead tracking-name text-ink">
                {p.supplierName}
              </Text>
              <Text className="font-body text-body text-muted">
                {[
                  location ? fill(copy.to, { location }) : null,
                  fill(copy.arrived, { n: count(arrived), total: count(total) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {closed ? (
                <Text className="pt-1 font-body-medium text-note text-ink">{copy.closed}</Text>
              ) : null}
            </TrayCard>
          </StaggerItem>
          <TrayCard inset="list" edge={copy.lines}>
            <View className="pt-1.5">
              {p.lines.map((line, i) => (
                <StaggerItem key={line.id} index={i + 1}>
                  {i > 0 ? <Divider /> : null}
                  <PurchaseLineRow
                    line={line}
                    closed={closed}
                    onScan={() =>
                      router.push({
                        pathname: '/receive/[id]',
                        params: { id: p.id, line: line.id },
                      })
                    }
                  />
                </StaggerItem>
              ))}
            </View>
          </TrayCard>
        </>
      )}
    </Screen>
  )
}
