import { useRouter } from 'expo-router'
import { BellOff, ChevronRight, TriangleAlert } from 'lucide-react-native'
import { Linking, Text, View } from 'react-native'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useKept } from '@/hooks/use-kept'
import { usePushSettings } from '@/hooks/use-push-settings'
import { useTheme } from '@/hooks/use-theme'
import { pushState, THIS_PHONE } from '@/lib/alert-state'
import { useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { sendTestAlert } from '@/lib/order-alerts'
import { ICON_STROKE } from '@/lib/theme'
import PillButton from './pill-button'
import PressScale from './press-scale'
import StaggerItem from './stagger-item'

/**
 * On Home while order alerts cannot reach this phone: red when the phone blocks them, a calm line
 * when only an open app rings. Nothing when the member turned alerts off themselves, or in Expo Go.
 */
export default function OrderAlertsNotice() {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const router = useRouter()
  const { colors } = useTheme()
  const push = useKept(pushState, THIS_PHONE)
  const settings = usePushSettings()

  // Event handlers
  const handleSettings = () => {
    Linking.openSettings().catch(() => undefined)
  }
  const handleTry = () => {
    sendTestAlert({ title: copy.testTitle, body: copy.testText }).catch(() => undefined)
  }

  // Early returns
  if (settings.data && !settings.data.alertsOn) return null
  if (push !== 'denied' && push !== 'failed') return null
  if (push === 'failed') {
    return (
      <StaggerItem index={0}>
        <PressScale
          scale={CARD_PRESS_SCALE}
          accessibilityRole="button"
          onPress={() => router.push('/order-alerts')}
          className="flex-row items-center gap-3 rounded-tray bg-tray p-4 active:opacity-80"
        >
          <BellOff size={19} color={colors.muted} strokeWidth={ICON_STROKE} />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="font-body-medium text-body text-ink">{copy.openOnlyTitle}</Text>
            <Text className="font-body text-note text-muted">{copy.openOnlyBody}</Text>
          </View>
          <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
        </PressScale>
      </StaggerItem>
    )
  }

  return (
    <StaggerItem index={0}>
      <View accessibilityRole="alert" className="rounded-tray bg-tray p-[0.3125rem]">
        <View className="gap-3 rounded-card bg-bad-soft p-4">
          <View className="flex-row items-center gap-2.5">
            <TriangleAlert size={20} color={colors['bad-ink']} strokeWidth={ICON_STROKE} />
            <Text className="min-w-0 flex-1 font-body-semibold text-row text-ink">
              {copy.cannotTitle}
            </Text>
          </View>
          <Text className="font-body text-note text-bad-ink">{copy.cannotBody}</Text>
          <View className="flex-row flex-wrap gap-2">
            <PillButton
              label={copy.openSettings}
              tone="strong"
              size="small"
              onPress={handleSettings}
            />
            <PillButton
              label={copy.testButton}
              tone="light"
              size="small"
              haptic
              onPress={handleTry}
            />
          </View>
        </View>
      </View>
    </StaggerItem>
  )
}
