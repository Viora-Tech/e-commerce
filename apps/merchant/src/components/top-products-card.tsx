import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { analyticsCopy } from '@/data/analytics'
import { analyticsHi } from '@/data/hi/analytics'
import { useTopProducts } from '@/hooks/use-analytics'
import { useCan } from '@/hooks/use-member'
import type { AnalyticsRange } from '@/lib/analytics-range'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import Divider from './divider'
import ErrorCard from './error-card'
import PressScale from './press-scale'
import ProductThumb from './product-thumb'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type TopProductsCardProps = { range: AnalyticsRange }

const SHOWN = 5

/** The five products that sold most in the range; a tap opens the product. */
export default function TopProductsCard({ range }: TopProductsCardProps) {
  // Hooks
  const copy = useCopy(analyticsCopy, analyticsHi)
  const router = useRouter()
  const can = useCan()
  const top = useTopProducts(range)

  // Event handlers
  const handleOpen = (id: string) => () =>
    router.push({ pathname: '/product/[id]', params: { id } })

  // Early returns
  if (top.isPending) return <SkeletonRows rows={3} />
  if (top.isError) {
    return <ErrorCard message={errorMessage(top.error)} onRetry={() => top.refetch()} />
  }

  // Render logic
  const rows = top.data.slice(0, SHOWN)
  const opens = can('products.read')

  return (
    <TrayCard key={range} inset="list">
      {rows.length === 0 ? (
        <Text className="p-3 font-body text-body text-muted">{copy.noProducts}</Text>
      ) : null}
      {rows.map((p, i) => (
        <StaggerItem key={p.productId ?? p.title} index={i}>
          {i > 0 ? <Divider inset /> : null}
          <PressScale
            scale={CARD_PRESS_SCALE}
            accessibilityRole={opens && p.productId ? 'button' : undefined}
            disabled={!opens || !p.productId}
            onPress={p.productId ? handleOpen(p.productId) : undefined}
            className="flex-row items-center gap-3 rounded-field p-3 active:bg-chip"
          >
            <ProductThumb uri={p.imageUrl} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text numberOfLines={2} className="font-body-medium text-body text-ink">
                {p.title}
              </Text>
              <Text className="font-body text-small text-muted">
                {fill(copy.sold, { n: count(p.units) })}
              </Text>
            </View>
            <Text className="font-body-semibold text-row text-ink">{money(p.revenuePaise)}</Text>
          </PressScale>
        </StaggerItem>
      ))}
    </TrayCard>
  )
}
