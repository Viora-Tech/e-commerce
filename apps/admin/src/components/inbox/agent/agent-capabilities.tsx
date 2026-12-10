'use client'

import {
  AiIcon,
  FileText,
  History,
  type IconComponent,
  Package,
  UserCog,
  Users,
} from '@commerce/ui/icons'
import { Switch } from '@commerce/ui/shadcn/switch'
import type { ReactNode } from 'react'
import Link from '@/components/layout/link'
import { inboxAgentContent } from '@/data/inbox-agent'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'

type AgentCapabilitiesProps = {
  /** Active products the agent can recommend ("Your products 18"). */
  products: number
  learn: boolean
  onLearnChange: (learn: boolean) => void
}

type Key = keyof typeof inboxAgentContent.capabilities
type Row = { key: Exclude<Key, 'title'>; icon: IconComponent; end?: ReactNode }

const CHIP =
  'inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-muted px-2 py-1 text-caption font-medium text-ink-strong transition-colors duration-150 hover:bg-row-hover focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:outline-none'

/**
 * Shopify Inbox › Agent › Capabilities: what the agent can do, one row each with a line under
 * it; Product information links to the products it sells, Store policies & FAQs to the
 * Knowledge base. Shopify's "Customer personalization" is our "Learn from your team" switch.
 */
export default function AgentCapabilities({
  products,
  learn,
  onLearnChange,
}: AgentCapabilitiesProps) {
  // Hooks
  const copy = useCopy(inboxAgentContent.capabilities)

  // Render logic
  const rows: Row[] = [
    {
      key: 'products',
      icon: Package,
      end: (
        <Link href={`${routes.products.list()}?status=active`} className={CHIP}>
          <Package aria-hidden="true" className="size-3.5" />
          {copy.products.chip}
          <span className="rounded bg-background px-1 tabular-nums">{products}</span>
        </Link>
      ),
    },
    {
      key: 'policies',
      icon: FileText,
      end: (
        <Link href={routes.salesChannels.inboxKnowledge()} className={CHIP}>
          <AiIcon aria-hidden="true" className="size-3.5" />
          {copy.policies.chip}
        </Link>
      ),
    },
    {
      key: 'learn',
      icon: History,
      end: (
        <Switch
          aria-label={copy.learn.title}
          checked={learn}
          onCheckedChange={(on) => onLearnChange(on)}
        />
      ),
    },
    { key: 'orders', icon: UserCog },
    { key: 'handoff', icon: Users },
  ]

  return (
    <section className="flex flex-col gap-2" aria-labelledby="agent-capabilities">
      <h2
        id="agent-capabilities"
        className="min-h-8 content-center text-body font-semibold text-ink-strong"
      >
        {copy.title}
      </h2>
      <ul className="flex flex-col divide-y divide-border rounded-xl border border-border surface-card px-4">
        {rows.map((r) => {
          const Icon = r.icon
          return (
            <li key={r.key} className="flex items-center gap-3 py-3">
              <Icon
                aria-hidden="true"
                className="size-4 shrink-0 self-start text-muted-foreground mt-0.5"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium text-ink-strong">{copy[r.key].title}</span>
                <span className="text-body text-muted-foreground">{copy[r.key].body}</span>
              </span>
              {r.end}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
