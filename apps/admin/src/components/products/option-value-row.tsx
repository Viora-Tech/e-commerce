'use client'

import { Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import { type KeyboardEvent, type ReactNode, useState } from 'react'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'

type OptionValueRowProps = {
  /** The option's name, for the field's label. */
  optionName: string
  value: string
  /** The drag grip that reorders the values. */
  handle: ReactNode
  /** True when `to` is another value of this option already. */
  isTaken: (to: string) => boolean
  /** Renames the value (and the variants that use it); called on blur or Enter. */
  onRename: (to: string) => void
  onRemove: () => void
}

/** One value of an option being edited: grip, the value as a field, and a bin. A rename lands
 *  when the field is left, so the variants follow the whole new name, not each keystroke. */
export default function OptionValueRow({
  optionName,
  value,
  handle,
  isTaken,
  onRename,
  onRemove,
}: OptionValueRowProps) {
  // Hooks
  const { variants: copy } = useCopy(productFormContent)
  const [draft, setDraft] = useState(value)

  // Helpers
  const clashes = (to: string) => to !== value && to !== '' && isTaken(to)

  // Event handlers
  const handleCommit = () => {
    const trimmed = draft.trim()
    if (!trimmed || clashes(trimmed)) {
      setDraft(value)
      return
    }
    if (trimmed !== value) onRename(trimmed)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    handleCommit()
  }

  // Render logic
  const trimmed = draft.trim()
  const clash = clashes(trimmed)

  return (
    <div className="flex items-center gap-2">
      {handle}
      <Input
        aria-label={copy.valueLabel(optionName, value)}
        aria-invalid={clash || undefined}
        title={clash ? copy.valueTaken(trimmed) : undefined}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={handleCommit}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        className="flex-1"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={copy.optionValueRemove(value)}
        className="text-muted-foreground hover:text-destructive"
        onClick={onRemove}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </div>
  )
}
