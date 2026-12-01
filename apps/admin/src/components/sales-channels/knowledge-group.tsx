'use client'

import type {
  KnowledgeFact as Fact,
  KnowledgeGroup as Group,
  KnowledgeKey,
  KnowledgeKind,
  KnowledgeValueInput,
} from '@commerce/core/agent-knowledge'
import {
  CircleCheck,
  CircleDashed,
  type IconComponent,
  MessageSquare,
  Plus,
  ShoppingBag,
  Store,
  Truck,
} from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { agentKnowledgeContent } from '@/data/agent-knowledge'
import { useCopy } from '@/hooks/use-copy'
import KnowledgeFact from './knowledge-fact'

type KnowledgeGroupProps = {
  group: Group
  /** This group's facts, in order. */
  defs: readonly { key: KnowledgeKey; kind: KnowledgeKind }[]
  facts: Partial<Record<KnowledgeKey, Fact>>
  /** Lower-case search words; facts that do not match are hidden. */
  query: string
  busy: boolean
  /** The fact being added from a chip, if it is in this group. */
  adding: KnowledgeKey | null
  onAdd: (key: KnowledgeKey | null) => void
  onSave: (key: KnowledgeKey, value: KnowledgeValueInput) => Promise<boolean>
  onPublish: (keys: KnowledgeKey[], published: boolean) => void
}

const ICONS: Record<Group, IconComponent> = {
  about: Store,
  brands: ShoppingBag,
  shopping: Truck,
  faq: MessageSquare,
}

/**
 * One category of Shopify's Knowledge base: icon and name above the card with "n of m published"
 * and Publish all / Unpublish all; the facts it has as rows; the ones it lacks as "+ name" chips
 * in a grey box ("You have no visible facts for this category" when it has none).
 */
export default function KnowledgeGroup({
  group,
  defs,
  facts,
  query,
  busy,
  adding,
  onAdd,
  onSave,
  onPublish,
}: KnowledgeGroupProps) {
  // Hooks
  const copy = useCopy(agentKnowledgeContent)

  // Helpers
  const matches = (key: KnowledgeKey) => {
    if (!query) return true
    const f = facts[key]
    const text = [
      copy.facts[key],
      f?.text,
      ...(f?.tags ?? []),
      ...(f?.faq ?? []).flatMap((q) => [q.q, q.a]),
    ]
      .join(' ')
      .toLowerCase()
    return text.includes(query)
  }

  // Render logic
  const present = defs.filter((d) => facts[d.key])
  const published = present.filter((d) => facts[d.key]?.published)
  const missing = defs.filter((d) => !facts[d.key] && d.key !== adding)
  const shown = defs.filter((d) => (facts[d.key] || d.key === adding) && matches(d.key))
  const allPublished = present.length > 0 && published.length === present.length
  const Icon = ICONS[group]
  const Ring = allPublished ? CircleCheck : CircleDashed

  // Early returns
  if (query && shown.length === 0) return null

  return (
    <section className="flex flex-col gap-2" aria-labelledby={`knowledge-${group}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
        <h2 id={`knowledge-${group}`} className="flex-1 text-body font-semibold text-ink-strong">
          {copy.groups[group]}
        </h2>
        <span className="flex items-center gap-1.5 text-caption text-muted-foreground tabular-nums">
          <Ring
            aria-hidden="true"
            className={allPublished ? 'size-3.5 text-success' : 'size-3.5'}
          />
          {copy.groupCount(published.length, present.length)}
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || present.length === 0}
          onClick={() =>
            allPublished
              ? onPublish(
                  present.map((d) => d.key),
                  false,
                )
              : onPublish(
                  present.filter((d) => !facts[d.key]?.published).map((d) => d.key),
                  true,
                )
          }
        >
          {allPublished ? copy.unpublishAll : copy.publishAll}
        </Button>
      </div>
      <div className="overflow-hidden rounded-xl border border-border surface-card">
        {shown.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {shown.map((d) => (
              <KnowledgeFact
                key={d.key}
                id={`fact-${d.key}`}
                label={copy.facts[d.key]}
                kind={d.kind}
                fact={facts[d.key]}
                busy={busy}
                startOpen={d.key === adding}
                onCancel={d.key === adding ? () => onAdd(null) : undefined}
                onSave={async (value) => {
                  const ok = await onSave(d.key, value)
                  if (ok && d.key === adding) onAdd(null)
                  return ok
                }}
                onPublish={(on) => onPublish([d.key], on)}
              />
            ))}
          </ul>
        ) : null}
        {missing.length > 0 && !query ? (
          <div className="m-3 flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
            {shown.length === 0 ? (
              <p className="text-body text-muted-foreground">{copy.noFacts}</p>
            ) : null}
            <div className="flex flex-wrap gap-1.5">
              {missing.map((d) => (
                <Button
                  key={d.key}
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-md px-2"
                  disabled={busy || adding !== null}
                  onClick={() => onAdd(d.key)}
                >
                  <Plus aria-hidden="true" />
                  {copy.facts[d.key]}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  )
}
