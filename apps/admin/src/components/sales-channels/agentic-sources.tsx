'use client'

import { ChevronDown, CircleAlert, CircleCheck } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Popover, PopoverContent, PopoverTrigger } from '@commerce/ui/shadcn/popover'
import Link from '@/components/layout/link'
import { agenticHomeContent } from '@/data/agentic-home'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type AgenticSourcesProps = {
  /** Products agents can see. */
  visible: number
  readiness: { score: number; issues: number }
  /** Knowledge base counts; null when they could not be read. */
  knowledge: { published: number; total: number } | null
  /** At or above this score the catalog reads as ready. */
  readyScore: number
}

/**
 * Shopify's Agentic "Sources" list: label on the left, value on the right. The catalog score is
 * Shopify's "Shopify Catalog · Ineligible ⌄" pill: it opens a card that says why and links to
 * the fix (our Catalog readiness page).
 */
export default function AgenticSources({
  visible,
  readiness,
  knowledge,
  readyScore,
}: AgenticSourcesProps) {
  // Hooks
  const copy = useCopy(agenticHomeContent.sources)
  const format = useFormat()

  // Render logic
  const ready = readiness.score >= readyScore
  const Icon = ready ? CircleCheck : CircleAlert

  return (
    <section className="flex flex-col gap-2" aria-labelledby="agentic-sources">
      <h2 id="agentic-sources" className="text-body font-semibold text-ink-strong">
        {copy.heading}
      </h2>
      <dl className="flex flex-col gap-1.5 text-body">
        {knowledge ? (
          <div className="flex items-center justify-between gap-3">
            <dt>
              <Link
                href={routes.salesChannels.agenticKnowledge()}
                className="text-foreground hover:underline"
              >
                {copy.knowledge}
              </Link>
            </dt>
            <dd className="text-muted-foreground tabular-nums">
              {copy.knowledgeCount(knowledge.published, knowledge.total)}
            </dd>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <dt className="text-foreground">{copy.catalog}</dt>
          <dd className="text-muted-foreground tabular-nums">
            {copy.products(format.number(visible))}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-foreground">{copy.score}</dt>
          <dd>
            <Popover>
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    className="-mr-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-body text-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  />
                }
              >
                <Icon
                  aria-hidden="true"
                  className={ready ? 'size-3.5 text-success' : 'size-3.5 text-warning'}
                />
                <span className="tabular-nums">{copy.scoreOf(readiness.score)}</span>
                <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 gap-3 p-4">
                <div className="flex flex-col">
                  <span className="text-body font-semibold text-ink-strong">{copy.score}</span>
                  <span className="text-caption text-muted-foreground">
                    {ready ? copy.ready : copy.needsWork}
                  </span>
                </div>
                <p
                  className={
                    ready
                      ? 'rounded-lg bg-success-soft p-3 text-body text-foreground'
                      : 'rounded-lg bg-warning-soft p-3 text-body text-foreground'
                  }
                >
                  {copy.scoreBody(readiness.issues)}
                </p>
                <Button
                  variant="secondary"
                  className="w-full"
                  nativeButton={false}
                  render={<Link href={routes.salesChannels.agenticReadiness()} />}
                >
                  {copy.scoreAction}
                </Button>
              </PopoverContent>
            </Popover>
          </dd>
        </div>
        <div className="flex items-center justify-between gap-3">
          <dt className="text-foreground">{copy.endpoint}</dt>
          <dd className="font-mono text-caption text-muted-foreground">{copy.endpointValue}</dd>
        </div>
      </dl>
    </section>
  )
}
