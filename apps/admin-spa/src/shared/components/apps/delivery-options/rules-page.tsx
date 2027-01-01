'use client'

import type { RouteRule } from '@commerce/core/delivery-options'
import { Button } from '@commerce/ui/shadcn/button'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import EmptyState from '@/components/layout/empty-state'
import SectionHead from '@/components/layout/section-head'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import SortableStack from '@/components/layout/sortable-stack'
import { appsContent } from '@/data/apps'
import { reorderLabels } from '@/data/common'
import { deliveryOptionsContent } from '@/data/delivery-options'
import { deliveryPagesContent } from '@/data/delivery-options-pages'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import type { RuleSuggestion } from './format'
import OffCouriersNote from './off-couriers-note'
import RuleDialog from './rule-dialog'
import type { RuleDraft } from './rule-draft'
import RuleOrderCard from './rule-order-card'
import { seedOf } from './rule-presets'
import RuleRow from './rule-row'
import RuleSuggestionsCard from './rule-suggestions-card'
import { useDeliveryOverview } from './use-delivery-overview'

/**
 * Apps → Delivery options → Product rules (Figma 929:12840): the rules in the order they win,
 * dragged to reorder (saved at once), "Add rule" in the head, Edit on each row.
 */
export default function DeliveryRulesPage() {
  // Hooks
  const apps = useCopy(appsContent)
  const copy = useCopy(deliveryOptionsContent)
  const pages = useCopy(deliveryPagesContent)
  const sortLabels = useCopy(reorderLabels)
  const router = useRouter()
  const { overview, failed: overviewFailed, reload } = useDeliveryOverview()
  const [rules, setRules] = useState<RouteRule[]>([])
  const [editing, setEditing] = useState<RouteRule | null>(null)
  const [open, setOpen] = useState(false)
  /** A new rule's first fields, from a suggestion; null: a blank rule. */
  const [seed, setSeed] = useState<Partial<RuleDraft> | null>(null)
  /** Bumped on every save, so suggestions a new rule covers go away. */
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (overview) setRules(overview.rules)
  }, [overview])

  // Event handlers
  const handleAdd = () => {
    setEditing(null)
    setSeed(null)
    setOpen(true)
  }
  const handleSuggestion = (s: RuleSuggestion) => {
    setEditing(null)
    setSeed(seedOf(s))
    setOpen(true)
  }
  const handleSaved = () => {
    reload()
    setVersion((v) => v + 1)
    // The sidebar's "Product rules N" comes from the layout: refresh it too (owner, 22 Nov 2026).
    router.refresh()
  }
  const handleEdit = (rule: RouteRule) => {
    setEditing(rule)
    setOpen(true)
  }
  const handleReorder = async (next: RouteRule[]) => {
    const before = rules
    setRules(next)
    try {
      await api.deliveryOptions.reorderRules({ ids: next.map((r) => r.id) })
    } catch (err) {
      setRules(before)
      toast.error(errorText(err, copy.failed))
    }
  }

  // Early returns
  if (!overview && overviewFailed) {
    return <LoadFailedState size="page" heading={apps.couldNotLoad.settings} onRetry={reload} />
  }
  if (!overview) return <SectionPageSkeleton cards={2} />

  // Render logic
  const names = new Map(overview.options.map((o) => [o.id, o.name]))

  return (
    <div className="flex flex-col gap-5">
      <SectionHead
        title={pages.pages.rules.title}
        intro={pages.pages.rules.intro}
        action={<Button onClick={handleAdd}>{copy.rules.add}</Button>}
      />
      <OffCouriersNote offApps={overview.offApps} />
      <section className="rounded-lg border border-panel-border bg-card">
        {rules.length === 0 ? (
          <EmptyState variant="inline" body={copy.rules.empty} className="mx-4 my-3" />
        ) : (
          <SortableStack
            items={rules}
            onReorder={handleReorder}
            getTitle={(r) => r.name}
            labels={sortLabels}
            className="flex flex-col divide-y divide-hairline"
            itemClassName="first:rounded-t-xl last:rounded-b-xl"
            renderItem={(r, { handle, isDragging }) => (
              <RuleRow
                rule={r}
                place={rules.indexOf(r) + 1}
                optionNames={names}
                offApps={overview.offApps}
                handle={handle}
                isDragging={isDragging}
                onEdit={() => handleEdit(r)}
              />
            )}
          />
        )}
      </section>
      <RuleOrderCard rules={rules} onSort={handleReorder} />
      <RuleSuggestionsCard version={version} onAdd={handleSuggestion} />
      <RuleDialog
        open={open}
        rule={editing}
        options={overview.options}
        offApps={overview.offApps}
        seed={seed}
        onOpenChange={setOpen}
        onSaved={handleSaved}
      />
    </div>
  )
}
