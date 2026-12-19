import { WifiOff } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { useTheme } from '@/hooks/use-theme'
import { useCopy } from '@/lib/copy'
import { ICON_STROKE } from '@/lib/theme'
import PillButton from './pill-button'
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
  const { colors } = useTheme()

  return (
    <TrayCard>
      <View className="flex-row items-center gap-3">
        <WifiOff size={18} color={colors.muted} strokeWidth={ICON_STROKE} />
        <Text className="min-w-0 flex-1 font-body text-body text-muted">
          {message ?? copy.loadFailed}
        </Text>
        {onRetry ? (
          <PillButton label={copy.retry} tone="light" size="small" onPress={onRetry} />
        ) : null}
      </View>
    </TrayCard>
  )
}
