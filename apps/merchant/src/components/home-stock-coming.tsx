import { dayKey } from '@commerce/dates'
import { useRouter } from 'expo-router'
import { Package } from 'lucide-react-native'
import { View } from 'react-native'
import { homeHi } from '@/data/hi/home'
import { serialsHi } from '@/data/hi/serials'
import { homeCopy } from '@/data/home'
import { serialsCopy } from '@/data/serials'
import { useStockComing } from '@/hooks/use-home-extras'
import { useInView } from '@/hooks/use-in-view'
import { useMay } from '@/hooks/use-member'
import { fill, useCopy } from '@/lib/copy'
import { count, dayWords } from '@/lib/format'
import type { ScrollWatch } from '@/lib/scroll-watch'
import { serverDate } from '@/lib/server-date'
import SkeletonCard from './skeleton-card'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'
import WaitingRow from './waiting-row'

type HomeStockComingProps = { watch: ScrollWatch }

/** The next stock to arrive, in one line (Figma V3). Its page is for receiving, so the role must too. */
export default function HomeStockComing({ watch }: HomeStockComingProps) {
  // Hooks
  const { coming: copy } = useCopy(homeCopy, homeHi)
  const { purchaseOrder } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const reads = useMay('inventory.read')
  const receives = useMay('inventory.write')
  const { inView, onLayout } = useInView(watch)
  const coming = useStockComing(reads && receives && inView)

  // Early returns
  if (!reads || !receives || (coming.isError && !coming.data) || coming.data === null) return null
  if (!coming.data) {
    return (
      <View onLayout={onLayout}>
        <SkeletonCard heightClass="h-[4.375rem]" busy={inView} />
      </View>
    )
  }

  // Render logic
  const { id, number, supplierName, expectedAt, left } = coming.data
  const day = dayWords(dayKey(serverDate(expectedAt)))

  return (
    <View onLayout={onLayout}>
      <StaggerItem index={0}>
        <TrayCard inset="list">
          <WaitingRow
            icon={Package}
            title={
              left === 1 ? fill(copy.unit, { day }) : fill(copy.units, { n: count(left), day })
            }
            body={[supplierName, fill(purchaseOrder, { n: number })].filter(Boolean).join(' · ')}
            onPress={() => router.push({ pathname: '/purchase-order/[id]', params: { id } })}
          />
        </TrayCard>
      </StaggerItem>
    </View>
  )
}
