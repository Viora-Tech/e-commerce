import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import {
  CHIP_DOT,
  CHIP_OUTLINE,
  CHIP_SOFT,
  CHIP_TEXT,
  type ChipTone,
} from '@/components/status/tone'

type StatusChipProps = {
  /**
   * `neutral` is every finished or quiet state. The coloured tones: success (good news: paid,
   * delivered), attention (waiting on someone), info (to do or in progress), violet (on the
   * way), danger (failed or owed).
   */
  tone?: ChipTone
  /** `soft`: tinted fill and border (default). `outline`: border only. `dot`: no box, a dot and ink text. */
  variant?: 'soft' | 'dot' | 'outline'
  /**
   * Draw the leading dot (default). Plain labels and tags that are not a state ("Required",
   * a tag name, a keyword) turn it off; ignored by `variant="dot"`.
   */
  dot?: boolean
  /** A hollow ring instead of the filled dot: a state still to do (Unpaid, To ship). */
  ring?: boolean
  children: ReactNode
  className?: string
}

/** Status chip (Figma "Badge"): 1.375rem tall, 0.375rem radius, dot + label, one tone per state. The one chip in the admin. */
export default function StatusChip({
  tone = 'neutral',
  variant = 'soft',
  dot: showDot = true,
  ring = false,
  children,
  className,
}: StatusChipProps) {
  // Render logic
  const dot = (
    <span
      aria-hidden="true"
      className={cn(
        'shrink-0 rounded-full',
        ring
          ? ['size-2 border-[0.09rem] border-current', variant === 'dot' && CHIP_TEXT[tone]]
          : ['size-1.5', variant === 'dot' ? CHIP_DOT[tone] : 'bg-current'],
      )}
    />
  )

  if (variant === 'dot') {
    return (
      <span
        className={cn(
          'inline-flex h-5.5 items-center gap-1.5 text-period font-medium whitespace-nowrap text-foreground',
          className,
        )}
      >
        {dot}
        {children}
      </span>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex h-5.5 items-center gap-1 rounded-[0.375rem] border px-2 text-period font-medium whitespace-nowrap',
        variant === 'outline' ? CHIP_OUTLINE[tone] : CHIP_SOFT[tone],
        className,
      )}
    >
      {showDot ? dot : null}
      {children}
    </span>
  )
}
