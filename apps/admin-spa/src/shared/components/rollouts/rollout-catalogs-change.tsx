'use client'

import type { RolloutCatalogOption } from '@commerce/core'
import { Folder, Plus, Trash2, X } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Switch } from '@commerce/ui/shadcn/switch'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import EmptyState from '@/components/layout/empty-state'
import ResourcePickDialog, {
  type PickResult,
  type PickTab,
} from '@/components/pickers/resource-pick-dialog'
import { rolloutsContent } from '@/data/rollouts'
import { useCopy } from '@/hooks/use-copy'
import { type CatalogChangeForm, catalogChangeBp, catalogChangeFrom } from './rollout-form-state'

type RolloutCatalogsChangeProps = {
  catalogs: CatalogChangeForm[]
  /** Every catalog with its settings now. */
  options: RolloutCatalogOption[]
  disabled: boolean
  onChange: (catalogs: CatalogChangeForm[]) => void
  onRemove: () => void
}

/** "−10%" / "+5%" for a catalog's adjustment now. */
const percentText = (bp: number) => `${bp < 0 ? '−' : '+'}${Math.abs(bp) / 100}%`

/** Most catalogs one rollout changes (`MAX_ROLLOUT_CATALOGS`). */
const MAX_CATALOGS = 50

/**
 * Shopify's Catalogs change: the catalogs whose status, price adjustment and "Include
 * compare-at price" the rollout sets at its start (an event puts them back at its end).
 */
export default function RolloutCatalogsChange({
  catalogs,
  options,
  disabled,
  onChange,
  onRemove,
}: RolloutCatalogsChangeProps) {
  // Hooks
  const {
    form: { catalogs: copy, changes },
  } = useCopy(rolloutsContent)
  const [picking, setPicking] = useState(false)

  // Helpers
  const patch = (id: string, p: Partial<CatalogChangeForm>) =>
    onChange(catalogs.map((c) => (c.catalogId === id ? { ...c, ...p } : c)))

  // Event handlers
  const handleDone = (result: PickResult) => {
    const kept = catalogs.filter((c) => result.ids.includes(c.catalogId))
    const added = options
      .filter((o) => result.ids.includes(o.id) && !catalogs.some((c) => c.catalogId === o.id))
      // A draft catalog is usually being put live for the sale.
      .map((o) => ({ ...catalogChangeFrom(o), status: 'active' as const }))
    onChange([...kept, ...added].slice(0, MAX_CATALOGS))
    setPicking(false)
  }

  // Render logic
  const tabs: PickTab[] = [
    {
      key: 'catalogs',
      label: copy.heading,
      search: copy.search,
      empty: copy.empty,
      load: async ({ search }) => {
        const term = search.trim().toLowerCase()
        const items = options.filter((o) => !term || o.name.toLowerCase().includes(term))
        return {
          total: items.length,
          items: items.map((o) => ({
            id: o.id,
            title: o.name,
            subtitle: o.markets.length > 0 ? o.markets.join(', ') : copy.noMarkets,
            thumb: 'none' as const,
            meta: copy.statuses[o.status],
          })),
        }
      },
    },
  ]

  return (
    <DataCard
      title={copy.heading}
      icon={<Folder aria-hidden="true" className="size-4 text-muted-foreground" />}
      count={catalogs.length}
      action={
        disabled ? null : (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            <Trash2 aria-hidden="true" />
            {changes.remove}
          </Button>
        )
      }
      footer={
        disabled ? null : (
          <Button variant="outline" onClick={() => setPicking(true)}>
            <Plus aria-hidden="true" />
            {copy.add}
          </Button>
        )
      }
      flush
    >
      {catalogs.length === 0 ? (
        <EmptyState variant="inline" body={copy.none} className="mx-4 my-3 md:mx-6" />
      ) : (
        <ul className="divide-y divide-border">
          {catalogs.map((c) => {
            const option = options.find((o) => o.id === c.catalogId)
            const name = c.name ?? option?.name ?? copy.deleted
            const rupee = option?.rupee ?? false
            const bad = catalogChangeBp(c) === null
            return (
              <li key={c.catalogId} className="flex flex-col gap-2 px-4 py-3 md:px-6">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
                    {name}
                  </span>
                  {disabled ? null : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={changes.remove}
                      onClick={() => onChange(catalogs.filter((x) => x.catalogId !== c.catalogId))}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={c.status}
                    disabled={disabled}
                    onValueChange={(v) =>
                      v !== null &&
                      patch(c.catalogId, {
                        status: v === 'draft' ? 'draft' : 'active',
                      })
                    }
                  >
                    <SelectTrigger aria-label={copy.statusOf(name)} className="w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">{copy.statuses.active}</SelectItem>
                      <SelectItem value="draft">{copy.statuses.draft}</SelectItem>
                    </SelectContent>
                  </Select>
                  {rupee ? null : (
                    <>
                      <div className="relative w-24">
                        <Input
                          inputMode="decimal"
                          aria-label={copy.percentOf(name)}
                          aria-invalid={bad ? true : undefined}
                          className="pr-7"
                          value={c.percent}
                          disabled={disabled}
                          onChange={(e) => patch(c.catalogId, { percent: e.target.value })}
                        />
                        <span className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-body text-muted-foreground">
                          %
                        </span>
                      </div>
                      <Select
                        value={c.direction}
                        disabled={disabled}
                        onValueChange={(v) =>
                          v !== null &&
                          patch(c.catalogId, { direction: v === 'up' ? 'up' : 'down' })
                        }
                      >
                        <SelectTrigger aria-label={copy.directionOf(name)} className="w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="down">{copy.decrease}</SelectItem>
                          <SelectItem value="up">{copy.increase}</SelectItem>
                        </SelectContent>
                      </Select>
                      <label
                        htmlFor={`rollout-compare-${c.catalogId}`}
                        className="inline-flex h-9 items-center gap-2 text-body text-foreground"
                      >
                        <Switch
                          id={`rollout-compare-${c.catalogId}`}
                          checked={c.includeCompareAt}
                          disabled={disabled}
                          onCheckedChange={(on) => patch(c.catalogId, { includeCompareAt: on })}
                        />
                        {copy.includeCompareAt}
                      </label>
                    </>
                  )}
                </div>
                <p className="text-caption text-muted-foreground">
                  {bad
                    ? copy.badPercent
                    : rupee
                      ? copy.rupee
                      : option
                        ? copy.now(
                            copy.statuses[option.status],
                            percentText(option.priceAdjustmentBp),
                            option.includeCompareAt,
                          )
                        : null}
                </p>
              </li>
            )
          })}
        </ul>
      )}
      <ResourcePickDialog
        open={picking}
        title={copy.pickTitle}
        tabs={tabs}
        selected={{ tab: 'catalogs', ids: catalogs.map((c) => c.catalogId) }}
        onClose={() => setPicking(false)}
        onDone={handleDone}
      />
    </DataCard>
  )
}
