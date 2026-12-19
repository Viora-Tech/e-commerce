import { useRouter } from 'expo-router'
import { PackageCheck } from 'lucide-react-native'
import { useState } from 'react'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useReceive } from '@/hooks/use-receive'
import { useScanner } from '@/hooks/use-scanner'
import { useSerialBatch } from '@/hooks/use-serial-batch'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { itemName } from '@/lib/product-words'
import { lineScans, outstanding } from '@/lib/serial-scan'
import type { PurchaseLine, PurchaseOrder } from '@/lib/serial-types'
import EmptyCard from './empty-card'
import PillButton from './pill-button'
import ReceiveSheet from './receive-sheet'
import ReceivedCard from './received-card'
import SerialProductLine from './serial-product-line'
import SerialScanList from './serial-scan-list'
import SerialScanView from './serial-scan-view'
import TrayCard from './tray-card'

type ReceiveScanProps = { po: PurchaseOrder; line: PurchaseLine; location: string }

/**
 * Scan into stock (Figma 1376:9385): one product of a purchase order, box by box. Scans stay on
 * the phone until the member says how many units came in; only then is anything saved.
 */
export default function ReceiveScan({ po, line, location }: ReceiveScanProps) {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState(0)
  const receiving = useReceive(po, line)
  const batch = useSerialBatch(lineScans(line.id), {
    limit: outstanding(line),
    own: [line.sku],
    paused: asking || receiving.received !== null,
  })
  const scanner = useScanner(batch.scan, { every: true, serials: true })

  // Event handlers
  const handleBack = () => {
    if (router.canGoBack()) router.back()
    else router.replace({ pathname: '/purchase-order/[id]', params: { id: po.id } })
  }
  const handleAsk = () => {
    receiving.clear()
    batch.hush()
    setAsked(asked + 1)
    setAsking(true)
  }
  const handleMore = () => {
    setAsking(false)
    receiving.again()
  }

  // Render logic
  const { receive: copy, scan } = all
  const left = outstanding(line)
  const n = batch.scans.length
  const { received } = receiving
  const hint =
    n === 0
      ? scan.hint
      : n >= left
        ? fill(scan.complete, { n: count(n) })
        : fill(scan.keepGoing, { n: count(n), total: count(left) })

  return (
    <SerialScanView
      scanner={scanner}
      eyebrow={fill(copy.eyebrow, { po: fill(all.purchaseOrder, { n: po.number }) })}
      title={copy.title}
      hint={hint}
      entryLabel={scan.add}
      onSerial={batch.type}
    >
      {received ? (
        <ReceivedCard
          received={received}
          onMore={left > 0 ? handleMore : undefined}
          onBack={handleBack}
        />
      ) : left === 0 ? (
        <EmptyCard icon={PackageCheck} title={copy.done} />
      ) : (
        <TrayCard edge={scan.edge} gapClass="gap-3.5">
          <SerialProductLine
            title={line.productTitle}
            variant={line.variantTitle}
            sub={line.sku}
            imageUrl={line.imageUrl}
            chip={
              n >= left
                ? { tone: 'ok', label: scan.allScanned }
                : { tone: 'warn', label: fill(scan.left, { n: count(left - n) }) }
            }
          />
          <SerialScanList batch={batch} limit={left} disabled={receiving.busy} />
          <PillButton label={copy.button} arrow haptic onPress={handleAsk} />
        </TrayCard>
      )}
      {/* A new key for each opening, so the count always starts empty. */}
      <ReceiveSheet
        key={asked}
        open={asking && !received}
        name={itemName(line.productTitle, line.variantTitle)}
        location={location}
        left={left}
        scanned={n}
        busy={receiving.busy}
        problem={receiving.problem}
        onReceive={receiving.receive}
        onCheck={receiving.check}
        onClose={() => setAsking(false)}
      />
    </SerialScanView>
  )
}
