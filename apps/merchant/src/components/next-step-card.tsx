import { Text } from 'react-native'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import Eyebrow from './eyebrow'
import PressScale from './press-scale'

type NextStepCardProps = {
  eyebrow: string
  title: string
  body: string
  onPress?: () => void
}

/** The dark "NEXT STEP" card at the foot of Home (Figma P1). */
export default function NextStepCard({ eyebrow, title, body, onPress }: NextStepCardProps) {
  return (
    <PressScale
      scale={CARD_PRESS_SCALE}
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      className="gap-2.5 rounded-night bg-night px-5 py-[1.125rem] active:opacity-90"
    >
      <Eyebrow tone="night">{eyebrow}</Eyebrow>
      <Text className="font-body-semibold text-stat text-white">{title}</Text>
      <Text className="font-body text-note text-night-sub">{body}</Text>
    </PressScale>
  )
}
