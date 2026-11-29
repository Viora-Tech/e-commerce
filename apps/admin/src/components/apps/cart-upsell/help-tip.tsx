'use client'

import { InfoIcon } from '@commerce/ui/icons'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'

type HelpTipProps = {
  /** The help line shown in the tooltip. */
  help: string
  /** Read out for the info button: "About hashtags". */
  label: string
}

/** A small (i) button whose tooltip holds a field's help, instead of a grey line under it. */
export default function HelpTip({ help, label }: HelpTipProps) {
  // Render logic
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-ink-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        }
      >
        <InfoIcon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-64">
        {help}
      </TooltipContent>
    </Tooltip>
  )
}
