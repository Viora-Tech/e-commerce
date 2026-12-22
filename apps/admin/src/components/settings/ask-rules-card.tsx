'use client'

import type { ReturnPolicy } from '@commerce/core/returns'
import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { useState } from 'react'
import DataCard from '@/components/layout/data-card'
import StatusChip from '@/components/layout/status-chip'
import ProductThumb from '@/components/products/product-thumb'
import LoadFailed from '@/components/states/load-failed'
import SimpleTable from '@/components/table/simple-table'
import { askRulesContent } from '@/data/returns'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { warrantyTermText } from '@/lib/warranty-term'
import AskDefaultsDialog from './ask-defaults-dialog'
import AskRuleDialog, { type AskRule } from './ask-rule-dialog'
import SettingsTableCell from './settings-table-cell'
import SettingsTableRow from './settings-table-row'

type AskRulesCardProps = {
  policy: ReturnPolicy
  onPatch: (p: Partial<ReturnPolicy>) => void
}

type Term = { length: number | null; unit: ReturnPolicy['warranty']['unit'] | null }

/**
 * Settings → Returns → What customers can ask for: refund, exchange and warranty per brand,
 * collection or product, with "All other products" (the shop's defaults) on top. Rules save on
 * their own; the defaults row changes the page's form, saved by the Save bar.
 */
export default function AskRulesCard({ policy, onPatch }: AskRulesCardProps) {
  // Hooks
  const copy = useCopy(askRulesContent)
  const { cover } = useCopy(warrantyDetailContent)
  const [editing, setEditing] = useState<AskRule | 'new' | 'defaults' | null>(null)
  const { data, failed, retry } = useLoad(() => api.aftercare.listWarrantyRules())

  // Helpers
  const nameOf = (r: AskRule) => r.brand ?? r.collectionTitle ?? r.productTitle ?? copy.gone
  const yesNo = (on: boolean) => (
    <StatusChip tone={on ? 'success' : 'neutral'} dot={false}>
      {on ? copy.allowed : copy.notAllowed}
    </StatusChip>
  )
  // Claims off for the shop: nothing is covered, whatever a rule says.
  const warrantyChip = (term: Term) => {
    const covered = policy.warranty.enabled && !!term.length && term.unit !== null
    return (
      <StatusChip tone={covered ? 'info' : 'neutral'} dot={false}>
        {covered ? warrantyTermText(term, cover.units, copy.noWarranty) : copy.noWarranty}
      </StatusChip>
    )
  }

  const editButton = (name: string, onClick: () => void) => (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={copy.editLabel(name)}
      onClick={onClick}
    >
      {copy.edit}
    </Button>
  )

  // Event handlers
  const handleSaved = () => {
    setEditing(null)
    retry()
  }

  // Render logic
  const c = copy.columns
  const columns = [
    { key: 'applies', label: c.applies },
    { key: 'refund', label: c.refund, className: 'w-32' },
    { key: 'exchange', label: c.exchange, className: 'w-32' },
    { key: 'warranty', label: c.warranty, className: 'w-32' },
    { key: 'edit', label: <span className="sr-only">{copy.edit}</span>, className: 'w-20' },
  ]

  return (
    <DataCard
      title={copy.title}
      subtitle={copy.description}
      id="returns-ask-rules-card"
      className="h-auto"
      action={
        <Button type="button" onClick={() => setEditing('new')} disabled={!data}>
          <Plus data-icon="inline-start" aria-hidden="true" />
          {copy.add}
        </Button>
      }
      flush
    >
      <div className="overflow-x-auto">
        <SimpleTable columns={columns} className="min-w-[40rem]" label={copy.title}>
          <SettingsTableRow>
            <SettingsTableCell>
              <span className="flex flex-col">
                <span className="font-medium text-ink-strong">{copy.allOther}</span>
                <span className="text-caption text-muted-foreground">{copy.defaultLabel}</span>
              </span>
            </SettingsTableCell>
            <SettingsTableCell>{yesNo(policy.enabled)}</SettingsTableCell>
            <SettingsTableCell>{yesNo(policy.exchanges)}</SettingsTableCell>
            <SettingsTableCell>{warrantyChip(policy.warranty)}</SettingsTableCell>
            <SettingsTableCell className="text-right">
              {editButton(copy.allOther, () => setEditing('defaults'))}
            </SettingsTableCell>
          </SettingsTableRow>
          {(data?.rules ?? []).map((r) => (
            <SettingsTableRow key={r.id}>
              <SettingsTableCell>
                <span className="flex min-w-0 items-center gap-3">
                  {r.kind === 'product' ? <ProductThumb url={r.imageUrl} /> : null}
                  <span className="flex min-w-0 flex-col">
                    <span className="line-clamp-2 font-medium whitespace-normal text-ink-strong">
                      {nameOf(r)}
                    </span>
                    <span className="text-caption text-muted-foreground">
                      {r.productCount === null
                        ? copy.kinds[r.kind]
                        : `${copy.kinds[r.kind]} · ${copy.productCount(r.productCount)}`}
                    </span>
                  </span>
                </span>
              </SettingsTableCell>
              <SettingsTableCell>{yesNo(policy.enabled && r.refundAllowed)}</SettingsTableCell>
              <SettingsTableCell>{yesNo(policy.exchanges && r.exchangeAllowed)}</SettingsTableCell>
              <SettingsTableCell>{warrantyChip(r)}</SettingsTableCell>
              <SettingsTableCell className="text-right">
                {editButton(nameOf(r), () => setEditing(r))}
              </SettingsTableCell>
            </SettingsTableRow>
          ))}
        </SimpleTable>
      </div>
      {data ? (
        data.rules.length > 1 ? (
          <p className="px-5 pt-3 text-caption text-muted-foreground">{copy.order}</p>
        ) : null
      ) : failed ? (
        <LoadFailed failed={failed} onRetry={retry} size="inline" className="px-5 pt-3" />
      ) : (
        <div className="px-5 pt-3">
          <Skeleton className="h-10 w-full" />
        </div>
      )}
      {editing === 'defaults' ? (
        <AskDefaultsDialog policy={policy} onPatch={onPatch} onClose={() => setEditing(null)} />
      ) : editing && data ? (
        <AskRuleDialog
          rule={editing === 'new' ? null : editing}
          brands={data.brands}
          exchangesOn={policy.exchanges}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
        />
      ) : null}
    </DataCard>
  )
}
