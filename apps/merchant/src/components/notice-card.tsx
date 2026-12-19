import type { LucideIcon } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { ICON_STROKE } from '@/lib/theme'

type NoticeCardProps = {
  icon: LucideIcon
  title: string
  body: string
  /** `bad` is something that went wrong; `quiet` only explains. */
  tone?: 'bad' | 'quiet'
}

/** A few words about the page that are not a button: what failed, or where the rest is done. */
export default function NoticeCard({ icon: Icon, title, body, tone = 'quiet' }: NoticeCardProps) {
  // Hooks
  const { colors } = useTheme()

  // Render logic
  const bad = tone === 'bad'

  return (
    <View
      accessibilityRole={bad ? 'alert' : undefined}
      className={`flex-row gap-3 rounded-tray p-4 ${bad ? 'bg-bad-soft' : 'bg-tray'}`}
    >
      <Icon size={19} color={bad ? colors['bad-ink'] : colors.muted} strokeWidth={ICON_STROKE} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className={`font-body-semibold text-body ${bad ? 'text-bad-ink' : 'text-ink'}`}>
          {title}
        </Text>
        <Text className={`font-body text-note ${bad ? 'text-bad-ink' : 'text-muted'}`}>{body}</Text>
      </View>
    </View>
  )
}
