import { useState } from 'react'
import { newCodeHi } from '@/data/hi/new-code'
import { serialsHi } from '@/data/hi/serials'
import { newCodeCopy } from '@/data/new-code'
import { serialsCopy } from '@/data/serials'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import { addsStock, itemStock, type NewCode, type NewCodeItem, withVariant } from '@/lib/new-code'
import NoteBox from './note-box'
import PillButton from './pill-button'
import SerialEntry from './serial-entry'
import SerialProductLine from './serial-product-line'
import SerialScanList from './serial-scan-list'
import TrayCard from './tray-card'

type NewCodeRoundProps = {
  flow: NewCodeFlow
  now: NewCode
  item: NewCodeItem
  /** No camera: the field is always open. */
  typing: boolean
}

/** Box after box: the product stays, the list grows, and nothing is saved until Finish. A
 * damaged label is typed, with the same checks as a scanned one. */
export default function NewCodeRound({ flow, now, item, typing }: NewCodeRoundProps) {
  // Hooks
  const words = useCopy(newCodeCopy, newCodeHi)
  const { scan } = useCopy(serialsCopy, serialsHi)
  const [typed, setTyped] = useState(false)

  // Render logic
  const { round: copy } = words
  const { batch, checking } = flow.round
  const n = batch.scans.length
  const entry = <SerialEntry label={scan.add} busy={checking || flow.busy} onSerial={batch.type} />
  const adds = addsStock(now)
  const after = fill(copy.after, { from: count(item.onHand), to: count(item.onHand + n) })
  const finish =
    n === 0
      ? words.finish
      : adds
        ? fill(copy.finishAdd, { n: count(n) })
        : n === 1
          ? copy.finishSaveOne
          : fill(copy.finishSave, { n: count(n) })

  return (
    <>
      <TrayCard edge={fill(copy.edge, { n: count(n) })} gapClass="gap-3.5">
        <SerialProductLine
          title={item.productTitle}
          sub={adds && n > 0 ? withVariant(item, after) : itemStock(item, words)}
          imageUrl={item.imageUrl}
        />
        {flow.unsure ? (
          <NoteBox tone="bad">
            {n === 1 ? copy.unsureOne : fill(copy.unsure, { n: count(n) })}
          </NoteBox>
        ) : null}
        {flow.problem ? <NoteBox tone="bad">{flow.problem}</NoteBox> : null}
        <SerialScanList
          batch={batch}
          disabled={flow.busy || flow.unsure}
          other={{ label: copy.change, onPress: flow.changeProduct }}
        />
        {typing && !flow.unsure ? entry : null}
        <PillButton
          label={flow.unsure ? words.tryAgain : finish}
          arrow
          haptic
          busy={flow.busy}
          disabled={n === 0 || checking}
          onPress={flow.finishRound}
        />
      </TrayCard>
      {typing || flow.unsure ? null : (
        <>
          {typed ? entry : null}
          <PillButton
            label={typed ? scan.hideType : scan.type}
            tone="light"
            onPress={() => setTyped(!typed)}
          />
        </>
      )}
    </>
  )
}
