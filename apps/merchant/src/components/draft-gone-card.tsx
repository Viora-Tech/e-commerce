import { useRouter } from 'expo-router'
import { FileX } from 'lucide-react-native'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useOrder } from '@/hooks/use-orders'
import { useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'

type DraftGoneCardProps = { id: string }

/** The draft became an order (it keeps its id) or was deleted. */
export default function DraftGoneCard({ id }: DraftGoneCardProps) {
  // Hooks
  const { gone: copy } = useCopy(newOrderCopy, newOrderHi)
  const router = useRouter()
  const made = useOrder(id)

  // Event handlers
  const handleOpen = () => router.replace({ pathname: '/order/[id]', params: { id } })

  return (
    <EmptyCard
      icon={FileX}
      title={copy.title}
      body={copy.body}
      {...(made.data ? { action: { label: copy.order, onPress: handleOpen } } : {})}
    />
  )
}
