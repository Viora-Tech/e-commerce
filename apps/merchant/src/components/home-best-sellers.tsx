import { useRouter } from 'expo-router'
import { ScrollView, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useBestSellers } from '@/hooks/use-home-extras'
import { useInView } from '@/hooks/use-in-view'
import { useMay } from '@/hooks/use-member'
import { useCopy } from '@/lib/copy'
import type { ScrollWatch } from '@/lib/scroll-watch'
import BestSellerTile from './best-seller-tile'
import SectionHead from './section-head'
import StaggerItem from './stagger-item'

type HomeBestSellersProps = { watch: ScrollWatch }

const PLACES = ['first', 'second', 'third']

/** What sold best in the last 7 days, in a row to swipe (Figma V3). */
export default function HomeBestSellers({ watch }: HomeBestSellersProps) {
  // Hooks
  const { sellers: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const allowed = useMay('analytics.read')
  const opens = useMay('products.read')
  const { inView, onLayout } = useInView(watch)
  const best = useBestSellers(allowed && inView)

  // Event handlers
  const handleAll = () =>
    router.navigate({ pathname: '/products', params: { tab: 'all', at: Date.now() } })
  const handleOpen = (id: string) => () =>
    router.push({ pathname: '/product/[id]', params: { id } })

  // Early returns
  if (!allowed || (best.isError && !best.data) || best.data?.length === 0) return null

  return (
    <View onLayout={onLayout} className="gap-2.5">
      <SectionHead title={copy.title} link={copy.all} onPress={handleAll} />
      {/* To both edges of the phone, with room under the tiles so their shadow is not cut. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4 -mb-6 -mt-1"
        contentContainerClassName="gap-2.5 px-4 pb-6 pt-1"
      >
        {best.data
          ? best.data.map((p, i) => (
              <StaggerItem key={p.productId} index={i}>
                <BestSellerTile
                  title={p.title}
                  imageUrl={p.imageUrl}
                  units={p.units}
                  revenuePaise={p.revenuePaise}
                  onPress={opens ? handleOpen(p.productId) : undefined}
                />
              </StaggerItem>
            ))
          : PLACES.map((key) => (
              <View key={key} className="h-[11rem] w-[8.875rem] rounded-[1.5rem] bg-surface p-1.5">
                <View className="h-28 rounded-[1.1875rem] bg-skeleton" />
              </View>
            ))}
      </ScrollView>
    </View>
  )
}
