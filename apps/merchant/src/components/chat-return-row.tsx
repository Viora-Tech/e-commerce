import { useRouter } from 'expo-router'
import { ChevronRight, Undo2 } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { returnsHi } from '@/data/hi/returns'
import { inboxCopy } from '@/data/inbox'
import { returnsCopy } from '@/data/returns'
import { useOrderReturns } from '@/hooks/use-returns'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import { ICON_STROKE } from '@/lib/theme'
import Divider from './divider'
import IconTile from './icon-tile'
import PressScale from './press-scale'

type ChatReturnRowProps = { orderId: string }

/** The newest return of the order above a chat, so the answer can be given there; else nothing. */
export default function ChatReturnRow({ orderId }: ChatReturnRowProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const { status } = useCopy(returnsCopy, returnsHi)
  const { colors } = useTheme()
  const router = useRouter()
  const returns = useOrderReturns(orderId)

  // Render logic
  const newest = returns.data?.returns.find((r) => r.status !== 'cancelled')

  // Early returns
  if (!newest) return null

  return (
    <>
      <Divider inset />
      <PressScale
        scale={CARD_PRESS_SCALE}
        accessibilityRole="button"
        onPress={() => router.push({ pathname: '/return/[id]', params: { id: newest.id } })}
        className="flex-row items-center gap-3 rounded-field p-2 active:bg-chip"
      >
        <IconTile icon={Undo2} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="font-body-medium text-body text-ink">
            {fill(copy.chat.return, { n: newest.number })}
          </Text>
        </View>
        <Text className="font-body text-small text-muted">{status[newest.status]}</Text>
        <ChevronRight size={18} color={colors.faint} strokeWidth={ICON_STROKE} />
      </PressScale>
    </>
  )
}
