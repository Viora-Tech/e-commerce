import { Text } from 'react-native'

type EyebrowProps = { children: string; tone?: 'muted' | 'night' }

/** Small spaced capitals that name a card or group ("CUSTOMER", "TODAY"). */
export default function Eyebrow({ children, tone = 'muted' }: EyebrowProps) {
  return (
    <Text
      className={`font-body-medium text-micro uppercase tracking-eyebrow ${tone === 'night' ? 'text-night-muted' : 'text-muted'}`}
    >
      {children}
    </Text>
  )
}
