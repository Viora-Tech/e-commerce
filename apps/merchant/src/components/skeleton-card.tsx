import { View } from 'react-native'
import SkeletonBlock from './skeleton-block'
import TrayCard from './tray-card'

type SkeletonCardProps = {
  /** The height of the card that will stand here, so nothing under it moves: `h-[10rem]`. */
  heightClass: string
  /** It loads now. Until then the shapes are still: nothing animates far below the screen. */
  busy: boolean
}

/** A grey stand-in as tall as the card it waits for. */
export default function SkeletonCard({ heightClass, busy }: SkeletonCardProps) {
  // Render logic
  const Shape = busy ? SkeletonBlock : View
  const still = busy ? '' : 'bg-skeleton'

  return (
    <TrayCard gapClass={`justify-center gap-3 ${heightClass}`}>
      <Shape className={`h-3 w-1/3 rounded-full ${still}`} />
      <Shape className={`h-3 w-2/3 rounded-full ${still}`} />
    </TrayCard>
  )
}
