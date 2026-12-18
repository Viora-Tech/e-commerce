import { WifiOff } from 'lucide-react-native'
import { Pressable, Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useCopy } from '@/lib/copy'
import { colors, ICON_STROKE } from '@/lib/theme'
import TrayCard from './tray-card'

type ErrorCardProps = {
  /** The server's words when it sent some; else "Could not load this". */
  message?: string | null
  onRetry?: () => void
}

/** A card that says a read failed, with Try again. */
export default function ErrorCard({ message, onRetry }: ErrorCardProps) {
  // Hooks
  const copy = useCopy(commonCopy, commonHi)

  return (
    <TrayCard>
      <View className="flex-row items-center gap-3">
        <WifiOff size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
        <Text className="min-w-0 flex-1 font-body text-body text-muted">
          {message ?? copy.loadFailed}
        </Text>
        {onRetry ? (
          <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            className="rounded-full bg-chip px-3.5 py-2 active:opacity-70"
          >
            <Text className="font-body-medium text-note text-ink">{copy.retry}</Text>
          </Pressable>
        ) : null}
      </View>
    </TrayCard>
  )
}
