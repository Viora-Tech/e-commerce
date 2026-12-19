import { useRouter } from 'expo-router'
import { Text } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { usePackScan } from '@/hooks/use-pack-scan'
import { useScanner } from '@/hooks/use-scanner'
import { useCanAddSerials } from '@/hooks/use-serials'
import { fill, useCopy } from '@/lib/copy'
import { keptPicks, unitsLeft } from '@/lib/pack-serials'
import type { PackingItem, PackingOrder } from '@/lib/serial-types'
import ErrorCard from './error-card'
import PackItems from './pack-items'
import PackResultCard from './pack-result-card'
import PillButton from './pill-button'
import SerialScanView from './serial-scan-view'
import SkeletonRows from './skeleton-rows'
import TrayCard from './tray-card'

type PackScanProps = { order: PackingOrder; items: PackingItem[]; parcelId: string | null }

/**
 * Pack an order (Figma 1376:9475): scan the unit, see that it is the right one, keep it. The
 * serials go out when the parcel is booked; nothing is sold by scanning.
 */
export default function PackScan({ order, items, parcelId }: PackScanProps) {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const canAdd = useCanAddSerials()
  const flow = usePackScan(order.id, parcelId, items, all.queued)
  const scanner = useScanner(
    (code) => {
      // A card opened by typing stays until it is answered, also with a label in view.
      const open = flow.busy || flow.answer !== null
      if (open || !flow.read(code)) scanner.next()
    },
    { serials: true },
  )

  // Event handlers
  const handleBack = () => {
    if (router.canGoBack()) router.back()
    else router.replace({ pathname: '/ship/[id]', params: { id: order.id } })
  }
  const handleKept = () => {
    if (unitsLeft(items, keptPicks.get(flow.id)) === 0) handleBack()
    else scanner.next()
  }
  const handlePack = () => {
    if (flow.answer?.scan && flow.keep(flow.answer.scan)) handleKept()
  }
  const handleAnother = () => {
    flow.clear()
    scanner.again()
  }

  // Render logic
  const { pack: copy, scan } = all
  const { answer, busy, picks, unread } = flow
  const left = unitsLeft(items, picks)
  const wrong = answer?.scan?.result === 'wrong_product'

  return (
    <SerialScanView
      scanner={scanner}
      eyebrow={fill(copy.eyebrow, { n: order.number })}
      title={copy.title}
      hint={unread ? scan.said[unread] : wrong ? copy.hintWrong : copy.hint}
      entryLabel={scan.find}
      busy={busy}
      onSerial={flow.read}
    >
      {!answer ? (
        <TrayCard edge={left === 0 ? copy.allDone : copy.toScan}>
          <PackItems items={items} picks={picks} id={flow.id} />
        </TrayCard>
      ) : answer.scan ? (
        <PackResultCard
          scan={answer.scan}
          canAdd={canAdd}
          busy={busy}
          problem={answer.failed ? (answer.message ?? all.noAnswer) : answer.message}
          onPack={handlePack}
          onAdd={(item) => flow.addAndPack(item, handleKept)}
          onAnother={handleAnother}
        />
      ) : answer.failed ? (
        <>
          <ErrorCard
            message={answer.message ?? fill(copy.failed, { serial: answer.serial })}
            onRetry={() => flow.check(answer.serial)}
          />
          <PillButton label={copy.another} tone="light" onPress={handleAnother} />
        </>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" className="font-body text-note text-muted">
            {fill(copy.checking, { serial: answer.serial })}
          </Text>
          <SkeletonRows rows={1} />
        </>
      )}
      <PillButton
        label={left === 0 ? copy.back : copy.skip}
        tone={left === 0 ? 'strong' : 'light'}
        disabled={busy}
        onPress={handleBack}
      />
    </SerialScanView>
  )
}
