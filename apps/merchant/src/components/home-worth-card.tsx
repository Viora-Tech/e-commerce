import { View } from 'react-native'
import Animated from 'react-native-reanimated'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useWorthDoing } from '@/hooks/use-home-extras'
import { useInView } from '@/hooks/use-in-view'
import { useCopy } from '@/lib/copy'
import { REVEAL } from '@/lib/motion'
import type { ScrollWatch } from '@/lib/scroll-watch'
import Divider from './divider'
import SkeletonCard from './skeleton-card'
import TrayCard from './tray-card'
import WorthBaskets from './worth-baskets'
import WorthRestock from './worth-restock'
import WorthWeakPage from './worth-weak-page'

type HomeWorthCardProps = { watch: ScrollWatch }

/** Worth doing (Figma V3): baskets and a best seller running out, or a quiet day's one idea. */
export default function HomeWorthCard({ watch }: HomeWorthCardProps) {
  // Hooks
  const { worth: copy } = useCopy(homeCopy, homeHi)
  const { inView, onLayout } = useInView(watch)
  const { loading, baskets, restock, weak } = useWorthDoing(inView)

  // Early returns
  if (loading) {
    return (
      <View onLayout={onLayout}>
        <SkeletonCard heightClass="h-[12rem]" busy={inView} />
      </View>
    )
  }
  if (!baskets && !restock && !weak) return null

  return (
    <View onLayout={onLayout}>
      <Animated.View entering={REVEAL}>
        <TrayCard edge={copy.title} gapClass="gap-3.5">
          {baskets ? (
            <WorthBaskets baskets={baskets.notRecovered} valuePaise={baskets.valuePaise} />
          ) : null}
          {baskets && restock ? <Divider /> : null}
          {restock ? <WorthRestock {...restock} /> : null}
          {weak ? <WorthWeakPage card={weak} /> : null}
        </TrayCard>
      </Animated.View>
    </View>
  )
}
