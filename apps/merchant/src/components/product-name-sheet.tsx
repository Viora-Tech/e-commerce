import { useEffect, useState } from 'react'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import { useCopy } from '@/lib/copy'
import ConfirmSheet from './confirm-sheet'
import TextField from './text-field'

/** As the server's limit on a product name. */
const NAME_MAX = 200

type ProductNameSheetProps = {
  open: boolean
  /** The name shown now: the saved one, or the one typed before and not saved yet. */
  name: string
  /** Takes the typed name into the page's unsaved changes; Save on the page sends it. */
  onPick: (name: string) => void
  onClose: () => void
}

/** "Change the name": one field; the new name waits on the page with the other changes. */
export default function ProductNameSheet({ open, name, onPick, onClose }: ProductNameSheetProps) {
  // Hooks
  const copy = useCopy(productsCopy, productsHi)
  const [text, setText] = useState(name)
  // Each opening starts from the name the page shows.
  useEffect(() => {
    if (open) setText(name)
  }, [open, name])

  // Event handlers
  const handleConfirm = () => {
    onPick(text.trim())
    onClose()
  }

  // Render logic
  const typed = text.trim()

  return (
    <ConfirmSheet
      open={open}
      title={copy.name.title}
      body={copy.name.body}
      confirmLabel={copy.name.confirm}
      disabled={typed.length === 0 || typed === name}
      onConfirm={handleConfirm}
      onClose={onClose}
    >
      <TextField
        label={copy.name.field}
        value={text}
        placeholder={copy.name.placeholder}
        maxLength={NAME_MAX}
        autoFocus
        returnKeyType="done"
        onChangeText={setText}
        onSubmitEditing={typed && typed !== name ? handleConfirm : undefined}
      />
    </ConfirmSheet>
  )
}
