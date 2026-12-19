import { useState } from 'react'
import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { type ReturnActProps, useReturnAct } from '@/hooks/use-return-act'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import ConfirmSheet from './confirm-sheet'
import NoteField from './note-field'

type ReturnDeclineSheetProps = ReturnActProps & { id: string; name: string }

/** Say no to a return: the customer reads the reason, so it has to be written first. */
export default function ReturnDeclineSheet({
  id,
  name,
  open,
  onClose,
  onUnsure,
}: ReturnDeclineSheetProps) {
  // Hooks
  const { act } = useCopy(returnsCopy, returnsHi)
  const { busy, error, close, send } = useReturnAct({ onClose, onUnsure })
  const [note, setNote] = useState('')

  // Event handlers
  const handleConfirm = () => send(() => api.returns.reject({ id, note: note.trim() }))

  // Render logic
  const copy = act.declineSheet

  return (
    <ConfirmSheet
      open={open}
      danger
      title={copy.title}
      body={fill(copy.body, { name })}
      confirmLabel={copy.confirm}
      disabled={note.trim() === ''}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    >
      <NoteField
        label={copy.reason}
        value={note}
        placeholder={copy.placeholder}
        disabled={busy}
        onChange={setNote}
      />
    </ConfirmSheet>
  )
}
