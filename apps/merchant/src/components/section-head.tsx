import { Text, View } from 'react-native'
import Eyebrow from './eyebrow'
import PressScale from './press-scale'

type SectionHeadProps = { title: string; link: string; onPress: () => void }

/** The line above a group of cards (Figma V3 "Latest orders"), with the way to all of it. */
export default function SectionHead({ title, link, onPress }: SectionHeadProps) {
  return (
    <View className="flex-row items-center justify-between gap-3 px-1.5 pt-1.5">
      <Eyebrow>{title}</Eyebrow>
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${link}`}
        hitSlop={14}
        onPress={onPress}
      >
        <Text className="font-body-medium text-small text-ink">{link}</Text>
      </PressScale>
    </View>
  )
}
