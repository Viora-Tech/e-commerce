'use client'

import type { KnowledgeOverview } from '@commerce/core'
import { ChevronRight } from '@commerce/ui/icons'
import Link from '@/components/layout/link'
import { agentKnowledgeContent } from '@/data/agent-knowledge'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type KnowledgePoliciesProps = { policies: KnowledgeOverview['policies'] }

/**
 * Shopify's Knowledge base "Policies" list: each policy a plain row with a grey badge when agents
 * cannot read it yet, and a chevron to Settings › Policies.
 */
export default function KnowledgePolicies({ policies }: KnowledgePoliciesProps) {
  // Hooks
  const copy = useCopy(agentKnowledgeContent)

  // Render logic
  return (
    <section className="flex flex-col gap-1" aria-labelledby="knowledge-policies">
      <h2 id="knowledge-policies" className="text-body font-semibold text-ink-strong">
        {copy.policies}
      </h2>
      <ul className="flex flex-col">
        {policies.map((p) => (
          <li key={p.type}>
            <Link
              href={routes.settings.policies()}
              className="group -mx-1.5 flex items-center gap-2 rounded-md px-1.5 py-1.5 text-body transition-colors duration-150 hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none motion-reduce:transition-none"
            >
              <span className="min-w-0 truncate text-foreground">{p.title}</span>
              {p.published ? null : (
                <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
                  {copy.policyHidden}
                </span>
              )}
              <ChevronRight
                aria-hidden="true"
                className="ml-auto size-4 shrink-0 text-muted-foreground"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
