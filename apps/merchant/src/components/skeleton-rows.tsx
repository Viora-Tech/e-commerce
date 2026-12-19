import { Fragment } from 'react'
import { View } from 'react-native'
import Divider from './divider'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

type SkeletonRowsProps = { rows?: number }

/** Grey shimmering stand-ins while a list loads (Figma V2 "Loading"). */
export default function SkeletonRows({ rows = 3 }: SkeletonRowsProps) {
  // Render logic
  const keys = Array.from({ length: rows }, (_, i) => i)

  return (
    <TrayCard inset="list">
      {keys.map((k) => (
        <Fragment key={k}>
          {k > 0 ? <Divider inset /> : null}
          <View className="flex-row items-center gap-3 p-3">
            <SkeletonBlock className="size-11 rounded-full" />
            <View className="flex-1 gap-2">
              <SkeletonBlock className="h-2.5 w-3/4 rounded-full" />
              <SkeletonBlock className="h-2.5 w-1/2 rounded-full" />
            </View>
            <SkeletonBlock className="h-2.5 w-14 rounded-full" />
          </View>
        </Fragment>
      ))}
    </TrayCard>
  )
}
