import type { LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import IconTile from './icon-tile'
import PillButton from './pill-button'
import TrayCard from './tray-card'

type EmptyCardProps = {
  icon: LucideIcon
  title: string
  body?: string
  /** Words on the card's edge, e.g. "All caught up". */
  edge?: string
  /** The title is a number worth showing big, e.g. "0 to ship". */
  big?: boolean
  action?: { label: string; onPress: () => void }
}

/** The calm empty state (Figma V2 "All caught up"). */
export default function EmptyCard({
  icon,
  title,
  body,
  edge,
  big = false,
  action,
}: EmptyCardProps) {
  return (
    <TrayCard inset="hero" edge={edge}>
      <View className="items-center gap-3 py-5">
        <IconTile icon={icon} size="large" tone="raised" />
        <Text
          className={`mt-1 text-center font-body-semibold text-ink ${big ? 'text-big tracking-title' : 'text-page tracking-name'}`}
        >
          {title}
        </Text>
        {body ? <Text className="text-center font-body text-body text-muted">{body}</Text> : null}
        {action ? (
          <View className="mt-2">
            <PillButton label={action.label} tone="strong" size="small" onPress={action.onPress} />
          </View>
        ) : null}
      </View>
    </TrayCard>
  )
}
