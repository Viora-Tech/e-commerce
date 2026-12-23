import { Fragment } from 'react'
import { View } from 'react-native'
import Divider from './divider'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

/**
 * The row it stands in for, so the list does not jump when the real rows arrive: `person` an
 * order or customer row (avatar, name and amount, one line, chips), `product` a product row
 * (photo, name, one line, a chip, the switch), `icon` a notification (icon tile and two lines),
 * `plain` any other list.
 */
export type SkeletonRowKind = 'plain' | 'person' | 'product' | 'icon'

type SkeletonRowsProps = { rows?: number; kind?: SkeletonRowKind }

/** Grey shimmering stand-ins while a list loads (Figma V2 "Loading"). */
export default function SkeletonRows({ rows = 3, kind = 'plain' }: SkeletonRowsProps) {
  // Render logic
  const keys = Array.from({ length: rows }, (_, i) => i)

  return (
    <TrayCard inset="list">
      {keys.map((k) => (
        <Fragment key={k}>
          {k > 0 ? <Divider inset /> : null}
          <Row kind={kind} />
        </Fragment>
      ))}
    </TrayCard>
  )
}

/** One stand-in row, sized like the real row of that kind. */
function Row({ kind }: { kind: SkeletonRowKind }) {
  // Early returns
  if (kind === 'person') {
    return (
      <View className="flex-row gap-3 p-3">
        <SkeletonBlock className="size-11 rounded-full" />
        <View className="flex-1 gap-2 pt-1">
          <View className="flex-row gap-3">
            <SkeletonBlock className="h-3 flex-1 rounded-full" />
            <SkeletonBlock className="h-3 w-16 rounded-full" />
          </View>
          <SkeletonBlock className="h-2.5 w-3/5 rounded-full" />
          <SkeletonBlock className="mt-1 h-5 w-20 rounded-full" />
        </View>
      </View>
    )
  }
  if (kind === 'product') {
    return (
      <View className="flex-row items-center gap-3 p-2.5">
        <SkeletonBlock className="size-[3.375rem] rounded-photo" />
        <View className="flex-1 gap-2">
          <SkeletonBlock className="h-3 w-3/4 rounded-full" />
          <SkeletonBlock className="h-2.5 w-1/2 rounded-full" />
          <SkeletonBlock className="h-5 w-16 rounded-full" />
        </View>
        <SkeletonBlock className="h-7 w-12 rounded-full" />
      </View>
    )
  }
  if (kind === 'icon') {
    return (
      <View className="flex-row items-center gap-3 p-3">
        <SkeletonBlock className="size-10 rounded-icon" />
        <View className="flex-1 gap-2">
          <SkeletonBlock className="h-3 w-3/4 rounded-full" />
          <SkeletonBlock className="h-2.5 w-1/2 rounded-full" />
        </View>
        <SkeletonBlock className="h-2.5 w-10 rounded-full" />
      </View>
    )
  }

  return (
    <View className="flex-row items-center gap-3 p-3">
      <SkeletonBlock className="size-11 rounded-full" />
      <View className="flex-1 gap-2">
        <SkeletonBlock className="h-2.5 w-3/4 rounded-full" />
        <SkeletonBlock className="h-2.5 w-1/2 rounded-full" />
      </View>
      <SkeletonBlock className="h-2.5 w-14 rounded-full" />
    </View>
  )
}
