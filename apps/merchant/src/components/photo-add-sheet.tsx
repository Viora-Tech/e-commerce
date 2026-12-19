import { Image } from 'expo-image'
import { Text, View } from 'react-native'
import { photosHi } from '@/data/hi/photos'
import { photosCopy } from '@/data/photos'
import type { PhotoSheetState } from '@/hooks/use-add-photo'
import { fill, useCopy } from '@/lib/copy'
import ConfirmSheet from './confirm-sheet'

type PhotoAddSheetProps = { name: string; live: boolean; sheet: PhotoSheetState }

const FILL = { width: '100%', height: '100%' } as const

/** The picked photo, where it will show, and how far the upload is. */
export default function PhotoAddSheet({ name, live, sheet }: PhotoAddSheetProps) {
  // Hooks
  const copy = useCopy(photosCopy, photosHi)

  // Render logic
  const { photo, busy, progress, error, blocked } = sheet
  const percent = Math.round(progress * 100)

  return (
    <ConfirmSheet
      open={sheet.open}
      title={copy.title}
      body={fill(live ? copy.bodyLive : copy.bodyOff, { name })}
      confirmLabel={error && !blocked ? copy.retry : copy.confirm}
      busy={busy}
      disabled={blocked}
      error={error}
      onConfirm={sheet.confirm}
      onClose={sheet.close}
    >
      <View className="h-64 overflow-hidden rounded-tray bg-surface">
        {photo ? (
          <Image
            source={{ uri: photo.uri }}
            accessibilityLabel={copy.preview}
            contentFit="contain"
            style={FILL}
          />
        ) : null}
      </View>
      {busy ? (
        <View className="gap-2 px-1">
          <Text accessibilityLiveRegion="polite" className="font-body-medium text-note text-ink">
            {percent < 100 ? fill(copy.sending, { n: percent }) : copy.finishing}
          </Text>
          <View
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            className="h-1.5 overflow-hidden rounded-full bg-chip"
          >
            <View className="h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
          </View>
        </View>
      ) : null}
    </ConfirmSheet>
  )
}
