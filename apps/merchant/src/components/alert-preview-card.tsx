import { Volume2, VolumeX } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { alertsCopy } from '@/data/alerts'
import { alertsHi } from '@/data/hi/alerts'
import { useTheme } from '@/hooks/use-theme'
import { BRAND } from '@/lib/brand-mark'
import { useCopy } from '@/lib/copy'
import { ICON_STROKE } from '@/lib/theme'
import BrandMark from './brand-mark'
import TrayCard from './tray-card'

type AlertPreviewCardProps = { soundOn: boolean }

/** How a new-order alert looks on the phone (Figma V2 "Preview"), with the sample's own words. */
export default function AlertPreviewCard({ soundOn }: AlertPreviewCardProps) {
  // Hooks
  const copy = useCopy(alertsCopy, alertsHi)
  const { colors } = useTheme()

  // Render logic
  const Volume = soundOn ? Volume2 : VolumeX

  return (
    <TrayCard tone="night" edge={copy.preview} gapClass="gap-3">
      <View className="mt-1 flex-row items-center gap-3 rounded-tile bg-night-line p-3">
        <View
          style={{ backgroundColor: BRAND.ink }}
          className="size-10 items-center justify-center rounded-icon"
        >
          <BrandMark height={24} color={BRAND.paper} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-baseline justify-between gap-3">
            <Text className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-night-muted">
              {copy.appName}
            </Text>
            <Text className="font-body text-eyebrow text-night-muted">{copy.now}</Text>
          </View>
          <Text numberOfLines={1} className="font-body-semibold text-body text-on-night">
            {copy.testTitle}
          </Text>
          <Text numberOfLines={1} className="font-body text-note text-on-night">
            {copy.testText}
          </Text>
        </View>
      </View>
      <View className="flex-row items-center gap-2">
        <Volume size={16} color={colors['night-accent']} strokeWidth={ICON_STROKE} />
        <Text className="min-w-0 flex-1 font-body text-small text-night-muted">
          {soundOn ? copy.previewSound : copy.previewSilent}
        </Text>
      </View>
    </TrayCard>
  )
}
