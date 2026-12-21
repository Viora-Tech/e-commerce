import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { countsOwn, type NewCodeItem } from '@/lib/new-code'
import { variantLabel } from '@/lib/product-words'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type NewCodeAddedProps = { flow: NewCodeFlow; item: NewCodeItem; onFinish: () => void }

/** What the round came to: the new count, the serials saved, and the ones left out with why. */
export default function NewCodeAdded({ flow, item, onFinish }: NewCodeAddedProps) {
  // Hooks
  const words = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { added: copy } = words
  const n = flow.result?.units ?? 0
  const stock = !!flow.result?.stock
  const refused = flow.result?.refused ?? []
  const one = n === 1
  const text =
    n === 0
      ? copy.none
      : fill(stock ? (one ? copy.stockOne : copy.stock) : one ? copy.serialsOne : copy.serials, {
          n: count(n),
          location: flow.placeName,
        })
  const edge = n === 0 ? copy.edgeNone : stock ? copy.edge : copy.edgeSaved

  return (
    <>
      <TrayCard edge={edge} edgeTone={n === 0 ? 'bad' : undefined} gapClass="gap-3.5">
        <SerialProductLine
          title={item.productTitle}
          sub={variantLabel(item.variantTitle)}
          imageUrl={item.imageUrl}
          chip={
            countsOwn(item)
              ? { tone: 'ok', label: fill(words.inStock, { n: count(item.onHand) }) }
              : undefined
          }
          chipUnder
        />
        <Text accessibilityLiveRegion="polite" className="font-body text-body text-muted">
          {text}
        </Text>
        {refused.length > 0 ? (
          <View accessibilityRole="alert" className="gap-2.5 rounded-tile bg-bad-soft px-3.5 py-3">
            <Text className="font-body-semibold text-note text-bad-ink">{copy.refused}</Text>
            {refused.map((r, i) => (
              <StaggerItem key={r.serial} index={i}>
                <Text className="font-body-medium text-body text-bad-ink">{r.serial}</Text>
                <Text className="font-body text-note text-bad-ink">{r.message}</Text>
              </StaggerItem>
            ))}
          </View>
        ) : null}
      </TrayCard>
      <PillButton label={copy.more} tone="light" onPress={flow.scanMore} />
      <PillButton label={words.finish} tone="light" onPress={onFinish} />
    </>
  )
}
