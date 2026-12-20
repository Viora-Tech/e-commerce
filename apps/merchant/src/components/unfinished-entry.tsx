import { useRouter } from 'expo-router'
import { ShoppingBasket } from 'lucide-react-native'
import { unfinishedHi } from '@/data/hi/unfinished'
import { unfinishedCopy } from '@/data/unfinished'
import { useBasketStats } from '@/hooks/use-unfinished'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import MenuRow from './menu-row'
import TrayCard from './tray-card'

/** The way into Unfinished from the Orders tab, with how many left checkout this week. */
export default function UnfinishedEntry() {
  // Hooks
  const copy = useCopy(unfinishedCopy, unfinishedHi)
  const router = useRouter()
  const stats = useBasketStats(7)

  // Render logic
  const n = stats.data?.notRecovered ?? 0

  return (
    <TrayCard inset="list">
      <MenuRow
        icon={ShoppingBasket}
        label={copy.entry}
        meta={n > 0 ? fill(copy.entryMeta, { n: count(n) }) : undefined}
        onPress={() => router.push('/unfinished')}
      />
    </TrayCard>
  )
}
