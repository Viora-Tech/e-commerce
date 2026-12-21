import { useRouter } from 'expo-router'
import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { serialsHi } from '@/data/hi/serials'
import { newCodeCopy } from '@/data/new-code'
import { serialsCopy } from '@/data/serials'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import { count, shortDate } from '@/lib/format'
import type { SerialRow } from '@/lib/serial-types'
import { STATUS_TONE } from '@/lib/serial-words'
import FactRow from './fact-row'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'

type NewCodeTakenProps = { flow: NewCodeFlow; unit: SerialRow }

/** The serial belongs to a piece already: which one, and where it went. */
export default function NewCodeTaken({ flow, unit }: NewCodeTakenProps) {
  // Hooks
  const { taken: copy } = useCopy(newCodeCopy, newCodeHi)
  const { status } = useCopy(serialsCopy, serialsHi)
  const router = useRouter()

  // Event handlers
  const handleOpen = () => router.push({ pathname: '/serial/[id]', params: { id: unit.id } })

  // Render logic
  const { order, cameInWith } = unit
  const sold = unit.status === 'sold'
  const n = flow.round.batch.scans.length
  const kept = n === 0 ? null : n === 1 ? copy.keptOne : fill(copy.kept, { n: count(n) })
  const date = order ? (order.soldAt ?? order.placedAt) : (cameInWith?.receivedAt ?? unit.addedAt)

  return (
    <>
      <TrayCard edge={copy.edge} gapClass="gap-3.5">
        <SerialProductLine
          title={unit.product.title}
          sub={unit.product.variantTitle}
          imageUrl={unit.product.imageUrl}
          chip={{
            tone: sold ? 'bad' : STATUS_TONE[unit.status],
            label: sold ? copy.sold : status[unit.status],
          }}
        />
        <View className="rounded-tile bg-chip px-3.5 py-1.5">
          <FactRow label={copy.serial} value={unit.serial} />
          {order ? (
            <FactRow label={copy.wentOut} value={fill(copy.order, { n: order.number })} />
          ) : (
            <FactRow
              label={copy.cameIn}
              value={cameInWith ? fill(copy.purchase, { n: cameInWith.number }) : copy.byHand}
            />
          )}
          <FactRow label={copy.date} value={shortDate(date)} />
        </View>
        <Text accessibilityRole="alert" className="font-body text-body text-muted">
          {[copy.body, kept].filter(Boolean).join(' ')}
        </Text>
        <PillButton label={copy.another} arrow onPress={flow.back} />
      </TrayCard>
      <PillButton label={copy.open} tone="light" onPress={handleOpen} />
    </>
  )
}
