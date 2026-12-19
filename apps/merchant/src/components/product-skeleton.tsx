import { View } from 'react-native'
import SkeletonBlock from './skeleton-block'
import SkeletonRows from './skeleton-rows'
import TrayCard from './tray-card'

/** The product page while it loads: photo, price card and stock rows in grey. */
export default function ProductSkeleton() {
  return (
    <>
      <SkeletonBlock className="h-64 rounded-tray" />
      <TrayCard inset="hero" gapClass="gap-4">
        <View className="flex-row items-center gap-2.5 pt-1">
          <SkeletonBlock className="size-10 rounded-icon" />
          <SkeletonBlock className="h-3 w-1/3 rounded-full" />
        </View>
        <SkeletonBlock className="h-11 w-3/5 rounded-tile" />
        <SkeletonBlock className="h-3 w-2/5 rounded-full" />
      </TrayCard>
      <SkeletonRows rows={2} />
    </>
  )
}
