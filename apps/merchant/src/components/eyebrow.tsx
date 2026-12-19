import { Text } from 'react-native'

type EyebrowProps = { children: string }

/** Small spaced capitals that name a card or group ("PAYMENT", "SHIP TO"). */
export default function Eyebrow({ children }: EyebrowProps) {
  return (
    <Text className="font-body-medium text-eyebrow uppercase tracking-eyebrow text-muted">
      {children}
    </Text>
  )
}
