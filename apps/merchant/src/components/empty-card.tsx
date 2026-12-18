import type { LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { colors, ICON_STROKE } from '@/lib/theme'
import TrayCard from './tray-card'

type EmptyCardProps = { icon: LucideIcon; title: string; body?: string }

/** The calm empty state (Figma P20 "All caught up"). */
export default function EmptyCard({ icon: Icon, title, body }: EmptyCardProps) {
  return (
    <TrayCard inset="hero">
      <View className="items-center gap-2.5 py-4">
        <View className="size-16 items-center justify-center rounded-tile bg-canvas">
          <Icon size={22} color={colors.ink} strokeWidth={ICON_STROKE} />
        </View>
        <Text className="font-body-bold text-heading text-ink">{title}</Text>
        {body ? <Text className="text-center font-body text-body text-muted">{body}</Text> : null}
      </View>
    </TrayCard>
  )
}
