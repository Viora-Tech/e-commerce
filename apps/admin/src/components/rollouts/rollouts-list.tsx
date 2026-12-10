'use client'

import type { RolloutView } from '@commerce/core'
import { permissions } from '@commerce/core/permissions'
import { Clock, Plus } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import { Card } from '@commerce/ui/shadcn/card'
import { useState } from 'react'
import EmptyState from '@/components/layout/empty-state'
import Link from '@/components/layout/link'
import PageBody from '@/components/layout/page-body'
import PillTabs from '@/components/layout/pill-tabs'
import MarketsTopBar from '@/components/markets/markets-top-bar'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { routes } from '@/lib/routes'
import RolloutRow from './rollout-row'
import RolloutsEmpty from './rollouts-empty'

type RolloutsListProps = {
  /** Every rollout but the archived ones, the newest first. */
  rollouts: RolloutView[]
}

const FILTERS = ['active', 'scheduled', 'draft', 'paused', 'ended'] as const
type Filter = (typeof FILTERS)[number] | null

const HEAD = 'h-10 px-3 text-left text-caption font-medium text-muted-foreground'

/**
 * Rollouts, as Shopify's list: the small "Rollouts" title; with none yet, Shopify's empty page
 * (headline, Create rollout, three feature lines, a timeline picture); otherwise one card with
 * status tabs on top and a grey-headed table of each rollout's status, type, start, end,
 * audience and changes.
 */
export default function RolloutsList({ rollouts }: RolloutsListProps) {
  // Hooks
  const copy = useCopy(rolloutsContent)
  const { hasPermission } = usePermissions()
  const [filter, setFilter] = useState<Filter>(null)

  // Render logic
  const canManage = hasPermission(permissions.ROLLOUTS_MANAGE)
  const shown = filter ? rollouts.filter((r) => r.status === filter) : rollouts
  const tabs = [
    { value: null, label: copy.filters.all, count: rollouts.length },
    ...FILTERS.map((f) => ({
      value: f,
      label: copy.filters[f],
      count: rollouts.filter((r) => r.status === f).length,
    })),
  ]
  const createButton = canManage ? (
    <Button nativeButton={false} render={<Link href={routes.rollouts.new()} />}>
      {copy.create}
    </Button>
  ) : null
  // Shopify's empty page has the plus on its button; the bar's button has none.
  const emptyButton = canManage ? (
    <Button nativeButton={false} render={<Link href={routes.rollouts.new()} />}>
      <Plus aria-hidden="true" />
      {copy.create}
    </Button>
  ) : null

  return (
    <PageBody>
      <MarketsTopBar
        section={{ label: copy.title, href: routes.rollouts.list(), icon: Clock }}
        actions={rollouts.length === 0 ? null : createButton}
      />
      {rollouts.length === 0 ? (
        <RolloutsEmpty action={emptyButton} />
      ) : (
        <Card className="gap-0 overflow-hidden rounded-lg p-0">
          <div className="overflow-x-auto border-b px-3 py-2">
            <PillTabs variant="segmented" tabs={tabs} value={filter} onChange={setFilter} />
          </div>
          <table className="w-full border-collapse text-body">
            <thead className="bg-muted/60">
              <tr>
                <th className={HEAD}>{copy.columns.name}</th>
                <th className={HEAD}>{copy.columns.status}</th>
                <th className={cn(HEAD, 'hidden sm:table-cell')}>{copy.columns.type}</th>
                <th className={cn(HEAD, 'hidden md:table-cell')}>{copy.columns.start}</th>
                <th className={cn(HEAD, 'hidden md:table-cell')}>{copy.columns.end}</th>
                <th className={cn(HEAD, 'hidden lg:table-cell')}>{copy.columns.audience}</th>
                <th className={cn(HEAD, 'hidden xl:table-cell')}>{copy.columns.changes}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <RolloutRow key={r.id} rollout={r} />
              ))}
            </tbody>
          </table>
          {shown.length === 0 ? (
            <div className="border-t">
              <EmptyState variant="plain" body={copy.empty.filtered} />
            </div>
          ) : null}
        </Card>
      )}
    </PageBody>
  )
}
