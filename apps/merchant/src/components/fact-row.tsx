import { Text, View } from 'react-native'

type FactRowProps = { label: string; value: string }

/** A name and its value on one line of a grey box (Figma "Now", "New", "Went out with"). */
export default function FactRow({ label, value }: FactRowProps) {
  return (
    <View accessible className="min-h-9 flex-row items-center justify-between gap-3 py-1.5">
      <Text className="font-body text-note text-muted">{label}</Text>
      <Text className="min-w-0 flex-shrink text-right font-body-semibold text-note text-ink">
        {value}
      </Text>
    </View>
  )
}
