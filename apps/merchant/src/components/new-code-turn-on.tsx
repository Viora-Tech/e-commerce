import { Text } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { countsOwn, itemStock, type NewCodeItem } from '@/lib/new-code'
import NewCodeHead from './new-code-head'
import NoteBox from './note-box'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'

type NewCodeTurnOnProps = { flow: NewCodeFlow; item: NewCodeItem }

/** "Turn on serial numbers?": the product does not use them yet, so a serial cannot be saved.
 * A member who may not change products is told to ask the owner. */
export default function NewCodeTurnOn({ flow, item }: NewCodeTurnOnProps) {
  // Hooks
  const words = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { turnOn: copy } = words
  const onHand = countsOwn(item) ? item.onHand : 0
  const may = flow.rights.products
  const missing = onHand === 1 ? copy.missingOne : fill(copy.missing, { n: count(onHand) })

  return (
    <>
      <NewCodeHead
        title={may ? copy.title : copy.offTitle}
        sub={may ? copy.sub : copy.offSub}
        onBack={flow.busy ? undefined : flow.back}
      />
      <TrayCard gapClass="gap-3.5">
        <SerialProductLine
          title={item.productTitle}
          sub={itemStock(item, words)}
          imageUrl={item.imageUrl}
        />
        <Text className="font-body text-body text-muted">{may ? copy.body : copy.off}</Text>
        {may && onHand > 0 ? <NoteBox tone="warn">{missing}</NoteBox> : null}
        {flow.problem ? <NoteBox tone={flow.stuck ? 'warn' : 'bad'}>{flow.problem}</NoteBox> : null}
        <PillButton
          label={may ? copy.button : words.stock.other}
          arrow
          haptic
          busy={flow.busy}
          disabled={flow.stuck}
          onPress={may ? flow.turnOn : flow.changeProduct}
        />
      </TrayCard>
      {may ? (
        <PillButton label={copy.later} tone="light" disabled={flow.busy} onPress={flow.back} />
      ) : null}
    </>
  )
}
