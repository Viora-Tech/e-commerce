import { View } from 'react-native'
import Divider from './divider'
import SkeletonBlock from './skeleton-block'
import SkeletonRows from './skeleton-rows'
import TrayCard from './tray-card'

/** The order page while it loads (Figma V2): the hero, the items and a small card in grey. */
export default function OrderSkeleton() {
  return (
    <>
      <TrayCard gapClass="gap-4">
        <View className="flex-row items-center gap-3 pt-1">
          <SkeletonBlock className="size-11 rounded-full" />
          <View className="flex-1 gap-2">
            <SkeletonBlock className="h-3 w-1/2 rounded-full" />
            <SkeletonBlock className="h-2.5 w-1/3 rounded-full" />
          </View>
        </View>
        <Divider />
        <SkeletonBlock className="h-10 w-3/5 rounded-tile" />
        <SkeletonBlock className="h-6 w-4/5 rounded-full" />
      </TrayCard>
      <SkeletonRows rows={2} />
      <TrayCard gapClass="gap-3">
        <SkeletonBlock className="h-3 w-1/3 rounded-full" />
        <SkeletonBlock className="h-3 w-2/3 rounded-full" />
        <SkeletonBlock className="h-3 w-1/2 rounded-full" />
      </TrayCard>
    </>
  )
}
