'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useRef, useState } from 'react'

type TruncatedTextProps = {
  text: string
  className?: string | undefined
  /** A hint shown on hover or focus whether or not the text is cut (a menu item's "what it does"). */
  tip?: string | undefined
}

/**
 * One line of text cut with an ellipsis; when it is cut, the full text shows in a tooltip on
 * hover or focus. Text that fits shows no tooltip, unless a `tip` is given.
 */
export default function TruncatedText({ text, className, tip }: TruncatedTextProps) {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    const el = ref.current
    setOpen(next && Boolean(tip || (el && el.scrollWidth > el.clientWidth)))
  }

  // Render logic
  return (
    <Tooltip open={open} onOpenChange={handleOpenChange}>
      <TooltipTrigger render={<span ref={ref} className={cn('min-w-0 truncate', className)} />}>
        {text}
      </TooltipTrigger>
      <TooltipContent side="left" className="max-w-64">
        {tip ?? text}
      </TooltipContent>
    </Tooltip>
  )
}
