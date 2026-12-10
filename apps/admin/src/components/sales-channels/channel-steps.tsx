'use client'

import { CircleCheck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { agenticHomeContent } from '@/data/agentic-home'
import { useCopy } from '@/hooks/use-copy'

type ChannelStep = {
  id: string
  done: boolean
  title: string
  body: string
  /** The step's page; or `onSelect` when the step opens a dialog here. */
  href?: string | undefined
  onSelect?: (() => void) | undefined
  /** The button's label; "Review" when none. */
  action?: string | undefined
}

type ChannelStepsProps = {
  id: string
  heading: string
  steps: readonly ChannelStep[]
}

/**
 * Shopify's "Get ready for Agentic Storefronts" box, used by every sales channel's setup: a
 * heading above one card, each step a soft inner tile with a done tick or a dashed ring, its
 * line, and a small grey button.
 */
export default function ChannelSteps({ id, heading, steps }: ChannelStepsProps) {
  // Hooks
  const copy = useCopy(agenticHomeContent)

  // Render logic
  return (
    <section className="flex flex-col gap-2" aria-labelledby={id}>
      <h2 id={id} className="text-body font-semibold text-ink-strong">
        {heading}
      </h2>
      <ul className="flex flex-col gap-2 rounded-xl border border-border surface-card p-3">
        {steps.map((step) => (
          <li
            key={step.id}
            className="flex items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2.5"
          >
            {step.done ? (
              <CircleCheck aria-label={copy.done} className="size-4 shrink-0 text-success" />
            ) : (
              <span
                role="img"
                aria-label={copy.todo}
                className="size-4 shrink-0 rounded-full border-2 border-dashed border-muted-foreground/60"
              />
            )}
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body font-medium text-ink-strong">{step.title}</span>
              <span className="text-caption text-muted-foreground">{step.body}</span>
            </span>
            {step.href ? (
              <Button
                size="sm"
                variant="secondary"
                nativeButton={false}
                render={<Link href={step.href} />}
              >
                {step.action ?? copy.review}
              </Button>
            ) : step.onSelect ? (
              <Button
                size="sm"
                variant={step.done ? 'secondary' : 'default'}
                onClick={step.onSelect}
              >
                {step.action ?? copy.review}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
