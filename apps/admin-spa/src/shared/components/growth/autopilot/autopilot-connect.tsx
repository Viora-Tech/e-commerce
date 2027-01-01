'use client'

import { FacebookLogo, GoogleLogo, InfoIcon, Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@commerce/ui/shadcn/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@commerce/ui/shadcn/tooltip'
import { AUTOPILOT_DOCS_URL, growthAutopilotContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'

/**
 * Shopify's "Connect to a channel" heading: an info glyph ("Learn more", our Autopilot guide) and
 * a + that lists the ad channels. Meta and Google Ads arrive with their apps, so both are listed
 * but cannot be picked yet.
 */
export default function AutopilotConnect() {
  // Hooks
  const copy = useCopy(growthAutopilotContent)

  // Render logic
  const a = copy.ads
  const channels = [
    { id: 'meta', icon: FacebookLogo, name: a.meta, soon: a.soon.meta },
    { id: 'google', icon: GoogleLogo, name: a.google, soon: a.soon.google },
  ]

  return (
    <section className="flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-1.5 text-body-strong text-foreground">
        {copy.sections.connect}
        <Tooltip>
          <TooltipTrigger
            render={
              <a
                href={AUTOPILOT_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                aria-label={copy.learnMore}
                className="inline-flex rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            }
          >
            <InfoIcon aria-hidden="true" className="size-4" />
          </TooltipTrigger>
          <TooltipContent>{copy.connect.info}</TooltipContent>
        </Tooltip>
      </h2>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon" className="size-7" />}
          aria-label={copy.connect.add}
        >
          <Plus aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {channels.map((ch) => (
            <DropdownMenuItem key={ch.id} disabled className="items-start gap-2">
              <ch.icon aria-hidden className="mt-0.5 size-4" />
              <span className="flex flex-col gap-0.5">
                <span className="text-body text-foreground">{ch.name}</span>
                <span className="text-caption text-muted-foreground">{ch.soon}</span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </section>
  )
}
