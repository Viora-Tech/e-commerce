'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { useState } from 'react'
import FormDialog from '@/components/layout/form-dialog'
import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { useCopy } from '@/hooks/use-copy'

type RenameCartDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialName: string
  busy: boolean
  onSave: (name: string) => Promise<void>
}

/** Rename a cart: one name field (up to 60 characters). */
export default function RenameCartDialog({
  open,
  onOpenChange,
  initialName,
  busy,
  onSave,
}: RenameCartDialogProps) {
  // Hooks
  const { renameDialog: copy } = useCopy(cartUpsellCartsContent)
  const [name, setName] = useState(initialName)

  // Render logic
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.title}
      submitLabel={copy.save}
      busy={busy}
      submitDisabled={!name.trim()}
      dirty={name !== initialName}
      onSubmit={() => onSave(name.trim())}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="cu-cart-name">{copy.label}</Label>
        <Input
          id="cu-cart-name"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
    </FormDialog>
  )
}
