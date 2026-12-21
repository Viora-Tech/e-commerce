import { Text } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { countsOwn, type NewCodeItem } from '@/lib/new-code'
import { variantLabel } from '@/lib/product-words'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'

type NewCodeSavedProps = { flow: NewCodeFlow; item: NewCodeItem; onFinish: () => void }

/** The barcode is on the product. The camera reads again, so the next box needs no tap. */
export default function NewCodeSaved({ flow, item, onFinish }: NewCodeSavedProps) {
  // Hooks
  const words = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { saved: copy } = words
  const { result } = flow
  const text = result?.stock
    ? fill(copy.addedAt, { n: count(result.units), location: flow.placeName })
    : copy.code

  return (
    <>
      <TrayCard edge={copy.edge} gapClass="gap-3.5">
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
      </TrayCard>
      <PillButton label={words.finish} tone="light" onPress={onFinish} />
    </>
  )
}
