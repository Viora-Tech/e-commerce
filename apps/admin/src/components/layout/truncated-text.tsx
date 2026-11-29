'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { useRef, useState } from 'react'

type TruncatedTextProps = {
  text: string
  className?: string | undefined
}

/**
 * One line of text cut with an ellipsis; when it is cut, the full text shows in a tooltip on
 * hover or focus. Text that fits shows no tooltip.
 */
export default function TruncatedText({ text, className }: TruncatedTextProps) {
  // Hooks
  const ref = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    const el = ref.current
    setOpen(next && Boolean(el && el.scrollWidth > el.clientWidth))
  }

  // Render logic
  return (
    <Tooltip open={open} onOpenChange={handleOpenChange}>
      <TooltipTrigger render={<span ref={ref} className={cn('min-w-0 truncate', className)} />}>
        {text}
      </TooltipTrigger>
      <TooltipContent side="left">{text}</TooltipContent>
    </Tooltip>
  )
}
