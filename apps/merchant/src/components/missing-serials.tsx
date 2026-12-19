import { useRouter } from 'expo-router'
import { PackageCheck, ScanBarcode } from 'lucide-react-native'
import { Text } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useCanAddSerials, useTrackedVariants } from '@/hooks/use-serials'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { CARD_PRESS_SCALE } from '@/lib/motion'
import Divider from './divider'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import PressScale from './press-scale'
import SerialProductLine from './serial-product-line'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

/** Products with units in stock that have no serial yet; a tap scans them. */
export default function MissingSerials() {
  // Hooks
  const { list: copy } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const tracked = useTrackedVariants()
  const canAdd = useCanAddSerials()

  // Early returns
  if (tracked.isPending) return <SkeletonRows rows={3} />
  if (tracked.isError) {
    return <ErrorCard message={errorMessage(tracked.error)} onRetry={() => tracked.refetch()} />
  }
  const missing = tracked.data.filter((t) => t.missing > 0)
  if (missing.length === 0) {
    return tracked.data.length === 0 ? (
      <EmptyCard icon={ScanBarcode} title={copy.off} body={copy.offBody} />
    ) : (
      <EmptyCard icon={PackageCheck} title={copy.allDone} body={copy.allDoneBody} />
    )
  }

  return (
    <TrayCard inset="list" edge={copy.missing}>
      <Text className="px-2.5 pb-1 pt-3 font-body text-note text-muted">{copy.missingBody}</Text>
      {missing.map((t, i) => (
        <StaggerItem key={t.variantId} index={i}>
          {i > 0 ? <Divider inset /> : null}
          <PressScale
            scale={CARD_PRESS_SCALE}
            accessibilityRole={canAdd ? 'button' : undefined}
            disabled={!canAdd}
            onPress={() =>
              router.push({ pathname: '/serial-add/[id]', params: { id: t.variantId } })
            }
            className="rounded-field p-2.5 active:bg-chip"
          >
            <SerialProductLine
              title={t.title}
              variant={t.variantTitle}
              sub={[t.sku, fill(copy.onHand, { n: count(t.onHand) })].filter(Boolean).join(' · ')}
              imageUrl={t.imageUrl}
              chip={{ tone: 'warn', label: fill(copy.missingCount, { n: count(t.missing) }) }}
            />
          </PressScale>
        </StaggerItem>
      ))}
    </TrayCard>
  )
}
