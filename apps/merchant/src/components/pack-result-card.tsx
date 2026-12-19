import { CircleAlert, TriangleAlert } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import { useTheme } from '@/hooks/use-theme'
import { fill, useCopy } from '@/lib/copy'
import { count, shortDate } from '@/lib/format'
import { packCard, scannedItem } from '@/lib/pack-serials'
import { packWords } from '@/lib/pack-words'
import { itemName } from '@/lib/product-words'
import type { PackingItem, PackScan } from '@/lib/serial-types'
import { ICON_STROKE } from '@/lib/theme'
import MoneyLine from './money-line'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'

type PackResultCardProps = {
  scan: PackScan
  /** May put an unknown number on record. */
  canAdd: boolean
  busy: boolean
  /** Why adding the number did not work. */
  problem: string | null
  onPack: () => void
  onAdd: (item: PackingItem) => void
  onAnother: () => void
}

/**
 * What one scan is (Figma 1376:9475 "Right item", 1376:9565 "Wrong item"): the right unit with
 * where it came from and who it goes to, or what was scanned against what the order needs.
 */
export default function PackResultCard({
  scan,
  canAdd,
  busy,
  problem,
  onPack,
  onAdd,
  onAnother,
}: PackResultCardProps) {
  // Hooks
  const all = useCopy(serialsCopy, serialsHi)
  const { colors } = useTheme()

  // Render logic
  const { pack: copy } = all
  const { unit, order } = scan
  const card = packCard(scan, canAdd)
  const right = scannedItem(scan)
  const good = card.kind === 'right'
  const words = good ? null : packWords(scan, card, copy)
  const came = unit?.cameInWith
  const po = came ? fill(all.purchaseOrder, { n: came.number }) : copy.byHand
  const chip =
    card.kind === 'right'
      ? right
        ? fill(copy.count, { n: count(right.n), total: count(right.item.toScan) })
        : copy.edge.right
      : copy.chip[card.kind]
  const [first] = card.addTo
  const Icon = card.tone === 'bad' ? TriangleAlert : CircleAlert

  return (
    <TrayCard
      edge={copy.edge[card.kind]}
      edgeTone={card.tone === 'bad' ? 'bad' : undefined}
      gapClass="gap-3.5"
    >
      {unit ? (
        <SerialProductLine
          title={unit.product.title}
          variant={unit.product.variantTitle}
          sub={good ? unit.product.sku : unit.serial}
          imageUrl={unit.product.imageUrl}
          chip={{ tone: card.tone, label: chip }}
        />
      ) : null}
      {good ? (
        <View className="gap-2.5 rounded-field bg-chip p-4">
          <MoneyLine label={copy.serial} value={scan.serial} />
          <MoneyLine
            label={copy.cameIn}
            value={came?.receivedAt ? `${po} · ${shortDate(came.receivedAt)}` : po}
          />
          <MoneyLine
            label={copy.goesTo}
            value={[order.customerName, order.city].filter(Boolean).join(', ')}
          />
        </View>
      ) : null}
      {words ? (
        <View accessibilityRole="alert" className="gap-1.5 rounded-field bg-chip p-4">
          <View className="flex-row items-center gap-2.5">
            <Icon size={16} color={colors.ink} strokeWidth={ICON_STROKE} />
            <Text className="min-w-0 flex-1 font-body-medium text-body text-ink">{words.lead}</Text>
          </View>
          {words.rest ? <Text className="font-body text-body text-ink">{words.rest}</Text> : null}
        </View>
      ) : null}
      {problem ? (
        <Text accessibilityRole="alert" className="font-body-medium text-note text-bad">
          {problem}
        </Text>
      ) : null}
      {card.action === 'pack' ? (
        <PillButton label={copy.pack} arrow haptic busy={busy} onPress={onPack} />
      ) : (
        <PillButton label={copy.another} arrow disabled={busy} onPress={onAnother} />
      )}
      {first && card.addTo.length === 1 ? (
        <PillButton label={copy.addAndPack} tone="light" busy={busy} onPress={() => onAdd(first)} />
      ) : null}
      {card.addTo.length > 1 ? (
        <View className="gap-2">
          <Text className="font-body-medium text-note text-muted">
            {copy.addWhich} {copy.addAndPack}:
          </Text>
          {card.addTo.map((item) => (
            <PillButton
              key={`${item.lineId}-${item.variantId}`}
              label={itemName(item.name, '')}
              tone="light"
              disabled={busy}
              onPress={() => onAdd(item)}
            />
          ))}
        </View>
      ) : null}
      {good ? (
        <PillButton label={copy.another} tone="light" disabled={busy} onPress={onAnother} />
      ) : null}
    </TrayCard>
  )
}
