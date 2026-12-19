import { useState } from 'react'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { type ReturnActProps, useReturnAct } from '@/hooks/use-return-act'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import type { ReturnCondition, ReturnDetail } from '@/lib/return-types'
import ChoiceChips from './choice-chips'
import ConfirmSheet from './confirm-sheet'
import NoteField from './note-field'
import SwitchRow from './switch-row'
import TrayCard from './tray-card'

type ReturnReceiveSheetProps = ReturnActProps & { detail: ReturnDetail; name: string }

const CONDITIONS: ReturnCondition[] = ['good', 'used', 'damaged']

/** A claimed item is faulty until it is tested, so it starts as damaged and off sale. */
const isFaulty = (r: ReturnDetail) => r.kind === 'warranty'

/** The parcel is here: how it looks, and whether the items go back into stock. */
export default function ReturnReceiveSheet({
  detail: r,
  name,
  open,
  onClose,
  onUnsure,
}: ReturnReceiveSheetProps) {
  // Hooks
  const { act } = useCopy(returnsCopy, returnsHi)
  const { busy, error, close, send } = useReturnAct({ onClose, onUnsure })
  const [condition, setCondition] = useState<ReturnCondition>(isFaulty(r) ? 'damaged' : 'good')
  const [restock, setRestock] = useState(r.policy.restockAutomatically && !isFaulty(r))
  const [note, setNote] = useState('')

  // Event handlers
  const handleCondition = (next: ReturnCondition) => {
    setCondition(next)
    setRestock(next === 'good' && r.policy.restockAutomatically)
  }
  const handleConfirm = () =>
    send(() =>
      api.returns.receive({ id: r.id, condition, restock, note: note.trim() || undefined }),
    )

  // Render logic
  const copy = act.receiveSheet

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      body={fill(copy.body, { name })}
      confirmLabel={copy.confirm}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    >
      <ChoiceChips
        label={copy.condition}
        options={CONDITIONS.map((value) => ({ value, label: copy[value] }))}
        value={condition}
        disabled={busy}
        onChange={handleCondition}
      />
      <TrayCard>
        <SwitchRow
          label={copy.restock}
          body={copy.restockBody}
          value={restock}
          disabled={busy}
          onChange={setRestock}
        />
      </TrayCard>
      <NoteField label={copy.note} value={note} disabled={busy} onChange={setNote} />
    </ConfirmSheet>
  )
}
