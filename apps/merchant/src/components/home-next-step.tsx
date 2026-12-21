import { useRouter } from 'expo-router'
import { homeHi } from '@/data/hi/home'
import { homeCopy } from '@/data/home'
import { useNextJob } from '@/hooks/use-home'
import { useMay } from '@/hooks/use-member'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import NextStepCard from './next-step-card'
import SkeletonBlock from './skeleton-block'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

/** The one thing to do next (Figma V3), or "All caught up". Gone when that is not known. */
export default function HomeNextStep() {
  // Hooks
  const copy = useCopy(homeCopy, homeHi)
  const router = useRouter()
  const allowed = useMay('orders.read')
  const { job, settled } = useNextJob()

  // Event handlers
  const handlePickup = () => router.push('/shipments')
  const handleShip = () =>
    router.navigate({ pathname: '/orders', params: { tab: 'toShip', at: Date.now() } })

  // Early returns
  if (!allowed) return null
  if (!settled) {
    return (
      <TrayCard tone="night" gapClass="h-[5.75rem] justify-center gap-2.5">
        <SkeletonBlock className="h-3.5 w-3/5 rounded-full opacity-20" />
        <SkeletonBlock className="h-2.5 w-2/5 rounded-full opacity-20" />
      </TrayCard>
    )
  }
  if (!job) return null

  // Render logic
  const card =
    job.kind === 'calm'
      ? { title: copy.calmTitle, body: copy.calmBody }
      : job.kind === 'pickup'
        ? {
            title: job.n === 1 ? copy.pickupTitleOne : fill(copy.pickupTitle, { n: count(job.n) }),
            body: copy.pickupBody,
            onPress: handlePickup,
          }
        : {
            title: job.n === 1 ? copy.shipTitleOne : fill(copy.shipTitle, { n: count(job.n) }),
            body: copy.shipBody,
            onPress: handleShip,
          }

  return (
    <StaggerItem index={0}>
      <NextStepCard eyebrow={copy.nextStep} {...card} />
    </StaggerItem>
  )
}
