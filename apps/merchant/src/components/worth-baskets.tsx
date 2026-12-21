import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { fill, useCopy } from '@/lib/copy'
import { count, money } from '@/lib/format'
import PillButton from './pill-button'

type WorthBasketsProps = { baskets: number; valuePaise: number }

/** Money left in baskets (Figma V3). The button only opens the list; nothing is sent from Home. */
export default function WorthBaskets({ baskets, valuePaise }: WorthBasketsProps) {
  // Hooks
  const { worth: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()

  return (
    <View className="flex-row items-end gap-2.5">
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-body-medium text-note text-muted">{copy.baskets}</Text>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          className="font-body-semibold text-[2rem] tracking-title text-ink"
        >
          {money(valuePaise)}
        </Text>
        <Text className="font-body text-small text-muted">
          {baskets === 1 ? copy.basketsBodyOne : fill(copy.basketsBody, { n: count(baskets) })}
        </Text>
      </View>
      <PillButton
        label={copy.remind}
        hint={copy.remindHint}
        tone="strong"
        size="small"
        onPress={() => router.push('/unfinished')}
      />
    </View>
  )
}
