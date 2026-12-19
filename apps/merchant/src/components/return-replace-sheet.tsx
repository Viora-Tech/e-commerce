import { returnsHi } from '@/data/hi/returns'
import { returnsCopy } from '@/data/returns'
import { type ReturnActProps, useReturnAct } from '@/hooks/use-return-act'
import { api } from '@/lib/api'
import { fill, useCopy } from '@/lib/copy'
import ConfirmSheet from './confirm-sheet'

type ReturnReplaceSheetProps = ReturnActProps & {
  id: string
  name: string
  /** The new item in a few words: "Arm Sleeve, L". */
  item: string
}

/** Make the free order that sends an exchange's new item; a second call finds the same order. */
export default function ReturnReplaceSheet({
  id,
  name,
  item,
  open,
  onClose,
  onUnsure,
}: ReturnReplaceSheetProps) {
  // Hooks
  const { act } = useCopy(returnsCopy, returnsHi)
  const { busy, error, close, send } = useReturnAct({ onClose, onUnsure })

  // Event handlers
  const handleConfirm = () => send(() => api.aftercare.sendNewItem({ id }))

  // Render logic
  const copy = act.replaceSheet

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      body={fill(copy.body, { name, item })}
      confirmLabel={copy.confirm}
      busy={busy}
      error={error}
      onConfirm={handleConfirm}
      onClose={close}
    />
  )
}
