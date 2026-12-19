import { Camera, CameraOff } from 'lucide-react-native'
import { Linking } from 'react-native'
import { scanHi } from '@/data/hi/scan'
import { scanCopy } from '@/data/scan'
import type { Scanner } from '@/hooks/use-scanner'
import { useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'
import PillButton from './pill-button'
import SkeletonRows from './skeleton-rows'

type ScanAskProps = {
  scanner: Scanner
  /** Goes to where the code is typed; left out when the field is on this page already. */
  onType?: () => void
  /** Other words for what the camera is for; the rest keeps the stock scanner's. */
  words?: Partial<typeof scanCopy.ask>
}

/** Instead of the camera: why it is needed, that it was refused, or that it did not start. */
export default function ScanAsk({ scanner, onType, words }: ScanAskProps) {
  // Hooks
  const { ask, again, type } = useCopy(scanCopy, scanHi)

  // Early returns
  const { permission } = scanner
  if (!permission) return <SkeletonRows rows={2} />

  // Render logic
  const copy = { ...ask, ...words }
  const card = permission.granted
    ? {
        icon: CameraOff,
        title: copy.brokenTitle,
        body: copy.brokenBody,
        action: { label: again, onPress: scanner.restart },
      }
    : permission.status === 'denied'
      ? {
          icon: CameraOff,
          title: copy.refusedTitle,
          body: copy.refusedBody,
          action: { label: copy.settings, onPress: () => void Linking.openSettings() },
        }
      : {
          icon: Camera,
          title: copy.title,
          body: copy.body,
          action: { label: copy.button, onPress: () => void scanner.request() },
        }

  return (
    <>
      <EmptyCard {...card} />
      {onType ? <PillButton label={type} tone="light" onPress={onType} /> : null}
    </>
  )
}
