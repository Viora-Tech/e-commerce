import type { BarcodeType } from 'expo-camera'
import { Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { newOrderHi } from '@/data/hi/new-order'
import { scanHi } from '@/data/hi/scan'
import { newOrderCopy } from '@/data/new-order'
import { scanCopy } from '@/data/scan'
import { useScanItem } from '@/hooks/use-scan-item'
import { useScanner } from '@/hooks/use-scanner'
import { priced, type VariantHit } from '@/hooks/use-variant-search'
import { fill, useCopy } from '@/lib/copy'
import { type DraftItem, itemCount } from '@/lib/draft-form'
import PillButton from './pill-button'
import ScanAsk from './scan-ask'
import ScanPanel from './scan-panel'
import ScanStage from './scan-stage'
import TrayCard from './tray-card'
import VariantHitRow from './variant-hit-row'

type ScanItemViewProps = {
  items: DraftItem[]
  onAdd: (item: DraftItem) => void
  onClose: () => void
}

/** Barcodes printed on products and the QR labels made in the admin. */
const CODES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr']

/** Scan items onto the order, one label after another, until Done. */
export default function ScanItemView({ items, onAdd, onClose }: ScanItemViewProps) {
  // Hooks
  const { scan: copy } = useCopy(newOrderCopy, newOrderHi)
  const stage = useCopy(scanCopy, scanHi)
  const insets = useSafeAreaInsets()
  const { state, find, pick, unknown, reset } = useScanItem((hit) => {
    const item = priced(hit)
    if (item) onAdd(item)
    return item !== null
  })
  const scanner = useScanner((code) => {
    if (!code) {
      unknown()
      scanner.next()
      return
    }
    // The camera waits for the answer, then reads the next label by itself.
    void find(code).then((goOn) => {
      if (goOn) scanner.next()
    })
  })

  // Event handlers
  const handlePick = (hit: VariantHit) => {
    pick(hit)
    scanner.next()
  }
  const handleAgain = () => {
    reset()
    scanner.again()
  }

  // Early returns
  if (!scanner.permission?.granted || scanner.broken) {
    return (
      <View
        style={{ paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }}
        className="flex-1 justify-center gap-4 bg-canvas px-4"
      >
        <ScanAsk scanner={scanner} words={copy.ask} />
        <PillButton label={copy.done} tone="light" onPress={onClose} />
      </View>
    )
  }

  // Render logic
  const hints = {
    ready: stage.hint,
    looking: copy.looking,
    added: fill(copy.added, { name: 'name' in state ? state.name : '' }),
    pick: copy.pick,
    unknown: copy.unknown,
    failed: copy.failed,
    noPrice: fill(copy.noPrice, { name: 'name' in state ? state.name : '' }),
  }
  const choosing = state.kind === 'pick'
  const n = itemCount(items)

  return (
    <ScanStage
      scanner={scanner}
      codes={CODES}
      eyebrow={copy.eyebrow}
      title={copy.title}
      hint={choosing ? null : hints[state.kind]}
      onClose={onClose}
    >
      {state.kind === 'pick' ? (
        <ScanPanel>
          <Text
            accessibilityRole="header"
            className="px-1 font-body-semibold text-page tracking-name text-ink"
          >
            {copy.pick}
          </Text>
          <TrayCard inset="list">
            {state.hits.map((hit) => (
              <VariantHitRow key={hit.key} hit={hit} onPick={() => handlePick(hit)} />
            ))}
          </TrayCard>
          <PillButton label={copy.again} tone="light" onPress={handleAgain} />
        </ScanPanel>
      ) : (
        <View
          pointerEvents="box-none"
          style={{ paddingBottom: insets.bottom + 16 }}
          className="absolute inset-x-0 bottom-0 px-4"
        >
          <PillButton
            label={n > 0 ? `${copy.done} · ${n}` : copy.done}
            tone={n > 0 ? 'accent' : 'light'}
            onPress={onClose}
          />
        </View>
      )}
    </ScanStage>
  )
}
