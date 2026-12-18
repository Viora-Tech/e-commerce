import { View } from 'react-native'
import SkeletonBlock from './skeleton-block'
import SkeletonRows from './skeleton-rows'
import TrayCard from './tray-card'

/** The order page while it loads (Figma P20): status line, items card and a money card in grey. */
export default function OrderSkeleton() {
  return (
    <>
      <View className="flex-row gap-2.5 pl-1.5">
        <SkeletonBlock className="h-3 w-16 rounded-full" />
        <SkeletonBlock className="h-3 w-20 rounded-full" />
        <SkeletonBlock className="h-3 w-24 rounded-full" />
      </View>
      <SkeletonRows rows={2} />
      <TrayCard gapClass="gap-3">
        <SkeletonBlock className="h-3 w-1/3 rounded-full" />
        <SkeletonBlock className="h-3 w-2/3 rounded-full" />
        <SkeletonBlock className="h-3 w-1/2 rounded-full" />
      </TrayCard>
    </>
  )
}
