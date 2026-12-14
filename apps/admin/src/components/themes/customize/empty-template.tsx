'use client'

import { AiIcon, FieldGroup, Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import type { MouseEvent } from 'react'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { MAIN_ZONE } from '@/lib/customize-doc'
import { anchorInFrame, anchorOf, useRequestInsert } from '@/lib/customize-insert-context'
import { usePanelOpener } from '@/lib/customize-panel'

type EmptyTemplateProps = {
  /** On the canvas: inside the store's frame, so its buttons fend off the store's styles. */
  canvas?: boolean | undefined
}

// `!` on the canvas: the store's unlayered `button` styles beat Tailwind there (#908).
const BUTTON =
  'inline-flex! h-8! items-center gap-1.5 rounded-lg! px-3! text-caption! leading-none! font-medium! normal-case! tracking-normal! focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

/**
 * A template with no sections (frame 36): a dashed box saying so, "Add section" (the Add
 * popover, at the top of the template) and "Build with AI" (the AI panel). The same box sits
 * in the Layers Template group and on the canvas between header and footer.
 */
export default function EmptyTemplate({ canvas }: EmptyTemplateProps) {
  // Hooks
  const copy = useCopy(customizeContent.tree)
  const requestInsert = useRequestInsert()
  const openPanel = usePanelOpener()

  // Event handlers
  const handleAdd = (e: MouseEvent<HTMLButtonElement>) => {
    const box = anchorOf(e.currentTarget)
    const frame = e.currentTarget.ownerDocument.defaultView?.frameElement
    requestInsert({
      zone: MAIN_ZONE,
      index: 0,
      anchor: frame ? anchorInFrame(frame, box) : box,
      side: canvas ? 'bottom' : 'right',
    })
  }

  // Render logic
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-lg border border-dashed border-border-strong bg-muted/40 px-3 py-4 text-center',
        // On the canvas: the admin's palette on a fixed light card, legible on any store colours.
        canvas && 'mx-auto my-10 w-full max-w-md bg-white text-[#303030]',
      )}
    >
      <FieldGroup aria-hidden className="size-5 text-muted-foreground" />
      <p className="m-0! text-caption font-medium">{copy.emptyPage}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={handleAdd}
          className={cn(BUTTON, 'border-0! bg-ink-strong! text-background!')}
        >
          <Plus aria-hidden className="size-4" />
          {copy.add}
        </button>
        <button
          type="button"
          onClick={() => openPanel('ai')}
          className={cn(BUTTON, 'border! border-border! bg-white! text-[#303030]!')}
        >
          <AiIcon aria-hidden className="size-4" />
          {copy.buildWithAi}
        </button>
      </div>
    </div>
  )
}
