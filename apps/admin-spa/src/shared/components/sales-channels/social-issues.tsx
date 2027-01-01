'use client'

import type { ReadinessIssue } from '@commerce/core/sales-channels'
import { Button } from '@commerce/ui/shadcn/button'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import { salesChannelsContent } from '@/data/sales-channels'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import IssueRow from './issue-row'

type SocialIssuesProps = {
  /** This channel's problems, worst first. */
  issues: readonly ReadinessIssue[]
  partner: string
  /** Connected: the list is what keeps products out, not a step before connecting. */
  live: boolean
}

const SHOWN = 6

/**
 * The channel's product problems, Shopify style: the heading, count and "Catalog readiness" link
 * above one card of rows, each with its fix button.
 */
export default function SocialIssues({ issues, partner, live }: SocialIssuesProps) {
  // Hooks
  const copy = useCopy(salesChannelsContent.socialPage)
  const shared = useCopy(salesChannelsContent)

  // Render logic
  return (
    <section className="flex flex-col gap-2" aria-labelledby="social-issues">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex min-w-0 flex-col">
          <h2 id="social-issues" className="text-body font-semibold text-ink-strong">
            {live ? copy.fixHeading : copy.beforeHeading}
            {issues.length > 0 ? (
              <span className="ml-2 text-caption font-normal text-muted-foreground tabular-nums">
                {issues.length}
              </span>
            ) : null}
          </h2>
          <p className="text-caption text-muted-foreground">
            {live ? copy.fixBody(partner) : copy.beforeBody(partner)}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.salesChannels.agenticReadiness()} />}
        >
          {shared.readiness.title}
        </Button>
      </div>
      <div className="overflow-hidden rounded-xl border border-border surface-card">
        {issues.length === 0 ? (
          <EmptyState variant="plain" size="sm" body={shared.readiness.empty} />
        ) : (
          <ul className="divide-y divide-border">
            {issues.slice(0, SHOWN).map((i) => (
              <IssueRow
                key={i.id}
                severity={i.severity}
                severityLabel={shared.readiness.severity[i.severity]}
                title={
                  i.kind === 'policy' ? (shared.readiness.policyNames[i.ref] ?? i.title) : i.title
                }
                kind={i.kind === 'policy' ? shared.readiness.policy : shared.readiness.product}
                detail={
                  i.rule === 'short_description'
                    ? copy.rules.short_description(partner, i.n ?? 0)
                    : i.rule === 'few_images'
                      ? copy.rules.few_images(partner, i.n ?? 0)
                      : i.rule === 'no_images' || i.rule === 'no_category'
                        ? shared.readiness.rules[i.rule]
                        : copy.rules[i.rule](partner)
                }
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                      <Link
                        href={
                          i.kind === 'policy'
                            ? routes.settings.policy(i.ref)
                            : routes.products.detail(i.ref)
                        }
                      />
                    }
                  >
                    {i.fix === 'ai'
                      ? shared.readiness.fixes.attributes
                      : shared.readiness.fixes[i.fix]}
                  </Button>
                }
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
