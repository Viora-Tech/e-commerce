'use client'

import { CircleCheck, Loader2Icon } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'

type SaveStatusProps = {
  dirty: boolean
  saving: boolean
}

/**
 * The top bar's save status beside undo and redo (Figma 682:82056, 697:3483): a green check with
 * "All changes saved", amber "Unsaved changes", or "Saving…" while Save runs. Screen readers hear
 * each change. The words drop under 1366px (frame 81); the icon and its title stay.
 */
export default function SaveStatus({ dirty, saving }: SaveStatusProps) {
  // Hooks
  const copy = useCopy(customizeContent.bar)

  // Render logic
  const label = saving ? copy.saving : dirty ? copy.unsaved : copy.upToDate

  return (
    <span
      role="status"
      aria-live="polite"
      title={label}
      className={cn(
        'flex shrink-0 items-center gap-1.5 text-caption whitespace-nowrap [&_svg]:size-4',
        saving ? 'text-muted-foreground' : dirty ? 'text-warning' : 'text-muted-foreground',
      )}
    >
      {saving ? (
        <Loader2Icon aria-hidden className="animate-spin motion-reduce:animate-none" />
      ) : dirty ? (
        <span aria-hidden className="mx-[0.3125rem] size-1.5 shrink-0 rounded-full bg-warning" />
      ) : (
        <CircleCheck aria-hidden weight="regular" className="text-success" />
      )}
      <span className="sr-only min-[85.375rem]:not-sr-only">{label}</span>
    </span>
  )
}
