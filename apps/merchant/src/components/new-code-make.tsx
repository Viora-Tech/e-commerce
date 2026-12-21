import { useState } from 'react'
import { Text } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { productsHi } from '@/data/hi/products'
import { newCodeCopy } from '@/data/new-code'
import { productsCopy } from '@/data/products'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { useCopy } from '@/lib/copy'
import type { NewCode } from '@/lib/new-code'
import { TITLE_MAX } from '@/lib/new-product'
import { groupedRupees } from '@/lib/rupees'
import NewCodeHead from './new-code-head'
import NoteBox from './note-box'
import PillButton from './pill-button'
import SoftField from './soft-field'
import TrayCard from './tray-card'

type NewCodeMakeProps = { flow: NewCodeFlow; now: NewCode }

/** "New product": a name and a price make a draft with the scanned code. */
export default function NewCodeMake({ flow, now }: NewCodeMakeProps) {
  // Hooks
  const { make: copy } = useCopy(newCodeCopy, newCodeHi)
  const { create } = useCopy(productsCopy, productsHi)
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')

  return (
    <>
      <NewCodeHead title={copy.title} sub={copy.sub} onBack={flow.busy ? undefined : flow.back} />
      <TrayCard inset="choices" gapClass="gap-2">
        <SoftField
          label={copy.name}
          value={title}
          placeholder={copy.namePlaceholder}
          maxLength={TITLE_MAX}
          returnKeyType="done"
          multiline
          autoFocus
          onChange={setTitle}
        />
        <SoftField
          label={copy.price}
          value={price}
          shown={groupedRupees(price)}
          prefix="₹"
          placeholder="0"
          keyboardType="decimal-pad"
          maxLength={12}
          returnKeyType="done"
          onChange={setPrice}
        />
        <SoftField
          label={now.kind === 'serial' ? copy.serial : copy.barcode}
          value={now.code}
          done={now.kind === 'barcode'}
        />
      </TrayCard>
      {flow.problem ? <NoteBox tone={flow.stuck ? 'warn' : 'bad'}>{flow.problem}</NoteBox> : null}
      <Text className="px-1.5 font-body text-body text-muted">{copy.note}</Text>
      <PillButton
        label={copy.button}
        arrow
        haptic
        busy={flow.busy}
        disabled={flow.stuck || title.trim() === ''}
        onPress={() => flow.makeProduct(title, price, create.problems)}
      />
    </>
  )
}
