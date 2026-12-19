import { Text, View } from 'react-native'
import { storeHi } from '@/data/hi/store'
import { storeCopy } from '@/data/store'
import { setThemeMode, type ThemeMode, useAppearanceState } from '@/lib/appearance-store'
import { useCopy } from '@/lib/copy'
import Eyebrow from './eyebrow'
import PressScale from './press-scale'
import TrayCard from './tray-card'

const MODES: ThemeMode[] = ['light', 'dark', 'system']
/** Three equal choices in the row. */
const SHARE = { flex: 1 }

/** Store tab › Appearance: light, dark or the phone's own setting, saved on this phone. */
export default function AppearanceCard() {
  // Hooks
  const { appearance: copy } = useCopy(storeCopy, storeHi)
  const { mode } = useAppearanceState()

  return (
    <TrayCard gapClass="gap-3">
      <View className="gap-0.5">
        <Eyebrow>{copy.eyebrow}</Eyebrow>
        <Text className="font-body-medium text-row text-ink">{copy.heading}</Text>
        <Text className="font-body text-note text-muted">{copy.body}</Text>
      </View>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={copy.label}
        className="flex-row gap-1 rounded-full bg-chip p-1"
      >
        {MODES.map((m) => {
          const on = m === mode
          return (
            <PressScale
              key={m}
              boxStyle={SHARE}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => setThemeMode(m).catch(() => undefined)}
              className={`min-h-11 items-center justify-center rounded-full px-2 ${on ? 'bg-strong' : ''}`}
            >
              <Text
                numberOfLines={1}
                className={`font-body-medium text-note ${on ? 'text-on-strong' : 'text-ink'}`}
              >
                {copy[m]}
              </Text>
            </PressScale>
          )
        })}
      </View>
      <Text className="font-body text-note text-muted">{copy.accentNote}</Text>
    </TrayCard>
  )
}
