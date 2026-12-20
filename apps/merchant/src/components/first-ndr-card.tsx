import { notificationsHi } from '@/data/hi/notifications'
import { notificationsCopy } from '@/data/notifications'
import { useCan } from '@/hooks/use-member'
import { useNdrQueue } from '@/hooks/use-shipments'
import { useCopy } from '@/lib/copy'
import NdrCard from './ndr-card'
import StaggerItem from './stagger-item'

/**
 * The failed delivery to answer first, on top of Notifications (Figma V2). Says nothing when there
 * is none or it cannot be read: Shipments has the whole list and its own error.
 */
export default function FirstNdrCard() {
  // Hooks
  const copy = useCopy(notificationsCopy, notificationsHi)
  const can = useCan()
  const queue = useNdrQueue(can('orders.read'))

  // Render logic
  const first = queue.data?.pages[0]?.items[0]

  // Early returns
  if (!first) return null

  return (
    <StaggerItem index={0}>
      <NdrCard item={first} canAct={can('orders.fulfil')} edge={copy.first} />
    </StaggerItem>
  )
}
