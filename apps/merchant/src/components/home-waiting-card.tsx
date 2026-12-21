import { useRouter } from 'expo-router'
import { MessageCircle, Truck, Undo2 } from 'lucide-react-native'
import { View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useInboxCounts } from '@/hooks/use-inbox'
import { useMay } from '@/hooks/use-member'
import { useReturnCounts } from '@/hooks/use-returns'
import { useShipmentCounts } from '@/hooks/use-shipments'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { waitingRows } from '@/lib/home-rules'
import Divider from './divider'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'
import WaitingRow from './waiting-row'

/** Home is glanced at, not watched: unread chats are counted as often as today's sales. */
const CHATS_MS = 60_000

/**
 * What waits for an answer (Figma V3): failed deliveries, unread chats, returns to approve. A row
 * shows only above zero, and the card only with a row. A count that failed or was refused (no
 * Inbox app, no permission) simply has no row.
 */
export default function HomeWaitingCard() {
  // Hooks
  const { waiting: copy } = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const parcels = useShipmentCounts(useMay('orders.read'))
  const chats = useInboxCounts(useMay('inbox.read'), CHATS_MS)
  const returns = useReturnCounts(useMay('orders.read'))

  // Render logic
  const rows = waitingRows({
    failed: parcels.data?.needsAttention,
    chats: chats.data?.unread,
    returns: returns.data?.requested,
  })
  const looks = {
    failed: {
      icon: Truck,
      bad: true,
      one: copy.failedOne,
      many: copy.failed,
      body: copy.failedBody,
      onPress: () => router.push('/shipments'),
    },
    chats: {
      icon: MessageCircle,
      bad: false,
      one: copy.chatsOne,
      many: copy.chats,
      body: copy.chatsBody,
      onPress: () => router.push('/inbox'),
    },
    returns: {
      icon: Undo2,
      bad: false,
      one: copy.returnsOne,
      many: copy.returns,
      body: copy.returnsBody,
      onPress: () => router.push('/returns'),
    },
  }

  // Early returns
  // All at once: rows that come in one by one would push each other down.
  if (parcels.isLoading || chats.isLoading || returns.isLoading || rows.length === 0) return null

  return (
    <TrayCard inset="list" edge={copy.title}>
      <View className="pt-1.5">
        {rows.map(({ key, n }, i) => {
          const { one, many, ...look } = looks[key]
          return (
            <StaggerItem key={key} index={i}>
              {i > 0 ? <Divider inset /> : null}
              <WaitingRow {...look} title={n === 1 ? one : fill(many, { n: count(n) })} />
            </StaggerItem>
          )
        })}
      </View>
    </TrayCard>
  )
}
