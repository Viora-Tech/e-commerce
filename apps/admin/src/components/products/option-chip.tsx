'use client'

import type { ReactNode } from 'react'
import { productFormContent } from '@/data/product-form'
import { useCopy } from '@/hooks/use-copy'
import type { OptionRow } from './form-state'

type OptionChipProps = {
  option: OptionRow
  /** The drag grip that reorders the options. */
  handle: ReactNode
  onEdit: () => void
}

/** A folded option (Shopify layout): grip, the name on top, every value as a chip under it.
 *  Click it to edit inline. */
export default function OptionChip({ option, handle, onEdit }: OptionChipProps) {
  // Hooks
  const { variants: copy } = useCopy(productFormContent)

  // Render logic
  const values = option.values.filter((v) => v.trim())

  return (
    <div className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-muted/40">
      <span className="-my-1.5 -ml-2 flex">{handle}</span>
      <button
        type="button"
        onClick={onEdit}
        aria-label={copy.editOption(option.name)}
        className="flex min-w-0 flex-1 flex-col gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
      >
        <span className="text-body-strong text-ink-strong">{option.name}</span>
        <span className="flex flex-wrap gap-1.5">
          {values.map((value) => (
            <span
              key={value}
              className="rounded-md bg-muted px-2 py-0.5 text-caption text-ink-strong"
            >
              {value}
            </span>
          ))}
        </span>
      </button>
    </div>
  )
}
