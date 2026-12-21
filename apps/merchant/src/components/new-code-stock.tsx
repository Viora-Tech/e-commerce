import { Check, Plus } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import {
  addsStock,
  codeLine,
  countsOwn,
  itemStock,
  type NewCode,
  type NewCodeItem,
  stockAnswered,
} from '@/lib/new-code'
import NewCodeHead from './new-code-head'
import NoteBox from './note-box'
import PayOption from './pay-option'
import PillButton from './pill-button'
import SerialProductLine from './serial-product-line'
import TrayCard from './tray-card'
import UnitsPill from './units-pill'

type NewCodeStockProps = { flow: NewCodeFlow; now: NewCode; item: NewCodeItem }

/**
 * "Is it new stock?": nothing is chosen at first. For a barcode this is the last step and saves;
 * for a serial the answer is for every box of the round, and nothing is saved yet.
 */
export default function NewCodeStock({ flow, now, item }: NewCodeStockProps) {
  // Hooks
  const words = useCopy(newCodeCopy, newCodeHi)

  // Event handlers
  const handleNext = () => {
    if (item.madeFromOthers && now.kind === 'serial') flow.changeProduct()
    else if (now.kind === 'serial') flow.toRound()
    else flow.saveCode()
  }

  // Render logic
  const { stock: copy } = words
  const serial = now.kind === 'serial'
  // A round after the first has no box yet, so its answer names no number.
  const first = serial && now.code !== ''
  const counts = countsOwn(item)
  const adds = addsStock(now)
  // After a lost answer only the same save may be sent, so the answers stay as they were.
  const locked = flow.busy || flow.unsure
  const { stock: mayAdd } = flow.rights
  const add = serial ? 1 : now.units
  const after = fill(copy.after, {
    from: count(item.onHand),
    to: count(item.onHand + add),
    location: flow.placeName,
  })
  const plain = !item.madeFromOthers
    ? copy.notCounted
    : serial
      ? copy.serialFromOthers
      : copy.fromOthers
  const label = flow.unsure
    ? words.tryAgain
    : serial
      ? item.madeFromOthers
        ? copy.other
        : copy.next
      : adds
        ? fill(copy.saveAdd, { n: count(now.units) })
        : copy.saveCode

  return (
    <>
      <NewCodeHead
        title={counts ? copy.title : copy.plainTitle}
        sub={codeLine(now, words)}
        onBack={locked || now.trail.length === 0 ? undefined : flow.back}
      />
      <TrayCard inset="choices" gapClass="gap-2.5">
        <View className="px-1 pt-1">
          <SerialProductLine
            title={item.productTitle}
            sub={itemStock(item, words)}
            imageUrl={item.imageUrl}
          />
        </View>
        {counts ? (
          <View accessibilityRole="radiogroup" className="gap-2.5">
            <PayOption
              icon={Plus}
              label={first ? copy.freshOne : copy.fresh}
              body={
                !mayAdd
                  ? copy.freshLocked
                  : first
                    ? after
                    : serial
                      ? copy.freshMore
                      : copy.freshBody
              }
              accent
              on={now.newStock === true}
              disabled={locked || !mayAdd}
              onPress={() => flow.answer({ newStock: true })}
            />
            {adds && !serial ? (
              <UnitsPill
                units={now.units}
                sub={after}
                words={copy}
                disabled={locked}
                onChange={(units) => flow.answer({ units })}
              />
            ) : null}
            <PayOption
              icon={Check}
              label={copy.counted}
              body={fill(copy.countedBody, { n: count(item.onHand) })}
              accent
              on={now.newStock === false}
              disabled={locked}
              onPress={() => flow.answer({ newStock: false })}
            />
          </View>
        ) : (
          <Text className="px-1 pb-1 font-body text-body text-muted">{plain}</Text>
        )}
        {serial && counts ? (
          <Text className="px-1 pb-1 font-body text-body text-muted">{copy.onePiece}</Text>
        ) : null}
        {flow.unsure ? <NoteBox tone="bad">{copy.unsure}</NoteBox> : null}
        {flow.problem ? <NoteBox tone="bad">{flow.problem}</NoteBox> : null}
        <PillButton
          label={label}
          arrow
          haptic
          busy={flow.busy}
          disabled={!stockAnswered(now)}
          onPress={handleNext}
        />
      </TrayCard>
    </>
  )
}
