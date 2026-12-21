import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { useCopy } from '@/lib/copy'
import { itemStock, type NewCode, type NewCodeItem } from '@/lib/new-code'
import FactRow from './fact-row'
import NewCodeHead from './new-code-head'
import NoteBox from './note-box'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'

type NewCodeReplaceProps = {
  flow: NewCodeFlow
  now: NewCode
  item: NewCodeItem
  onKeep: () => void
}

/** "Replace the barcode?": the product has another one, so nothing is written over it unasked. */
export default function NewCodeReplace({ flow, now, item, onKeep }: NewCodeReplaceProps) {
  // Hooks
  const words = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { replace: copy } = words

  return (
    <>
      <NewCodeHead title={copy.title} sub={copy.sub} onBack={flow.back} />
      <TrayCard gapClass="gap-3.5">
        <SerialProductLine
          title={item.productTitle}
          sub={itemStock(item, words)}
          imageUrl={item.imageUrl}
        />
        {flow.problem ? <NoteBox tone="warn">{flow.problem}</NoteBox> : null}
        <View className="rounded-tile bg-chip px-3.5 py-1.5">
          <FactRow label={copy.now} value={item.barcode ?? ''} />
          <FactRow label={copy.next} value={now.code} />
        </View>
        <Text className="font-body text-body text-muted">{copy.body}</Text>
        <PillButton label={copy.button} arrow haptic onPress={flow.toStock} />
      </TrayCard>
      <PillButton label={copy.keep} tone="light" onPress={onKeep} />
    </>
  )
}
