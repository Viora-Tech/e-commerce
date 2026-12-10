'use client'

import { XIcon } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { useEffect, useState } from 'react'
import Link from '@/components/layout/link'
import { AUTOPILOT_DOCS_URL, growthHomeContent } from '@/data/growth-home'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import AutopilotIllustration from './autopilot-illustration'

type AutopilotHeroProps = {
  enabled: boolean
  /** Proposals waiting for approval. */
  waiting: number
}

/** Remembered per browser, as Shopify's dismissed cards are per viewer. */
const DISMISSED_KEY = 'growth.autopilot-hero.dismissed'

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * The overview's top banner, as Shopify's: "Run your marketing on autopilot", what it does, Get
 * started (or Review proposals) and Learn more, the small picture on the right and × to dismiss.
 */
export default function AutopilotHero({ enabled, waiting }: AutopilotHeroProps) {
  // Hooks
  const copy = useCopy(growthHomeContent.hero)
  const [dismissed, setDismissed] = useState(true)
  useEffect(() => setDismissed(readDismissed()), [])

  // Event handlers
  const handleDismiss = () => {
    setDismissed(true)
    try {
      window.localStorage.setItem(DISMISSED_KEY, '1')
    } catch {
      // Storage blocked: hidden for this visit only.
    }
  }

  // Early returns
  if (dismissed) return null

  // Render logic
  const body = !enabled ? copy.body : waiting > 0 ? copy.waiting(waiting) : copy.on

  return (
    <Card inset={6} className="relative flex-row flex-wrap items-center justify-between gap-6">
      <Button
        variant="ghost"
        size="icon"
        aria-label={copy.dismiss}
        className="absolute top-3 right-3 size-7"
        onClick={handleDismiss}
      >
        <XIcon aria-hidden="true" />
      </Button>
      <div className="flex max-w-xl flex-col gap-3">
        <p className="text-card-title text-foreground">{copy.title}</p>
        <p className="text-body text-muted-foreground">{body}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button render={<Link href={routes.growth.autopilot()} />} nativeButton={false}>
            {enabled ? copy.review : copy.getStarted}
          </Button>
          <Button
            variant="outline"
            render={<a href={AUTOPILOT_DOCS_URL} target="_blank" rel="noreferrer" />}
            nativeButton={false}
          >
            {copy.learnMore}
          </Button>
        </div>
      </div>
      <div className="pr-8">
        <AutopilotIllustration label={copy.illustration} />
      </div>
    </Card>
  )
}
