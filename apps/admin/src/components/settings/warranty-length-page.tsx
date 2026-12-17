'use client'

import { Pencil, Plus, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import EmptyState from '@/components/layout/empty-state'
import PageHeader from '@/components/layout/page-header'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import ProductThumb from '@/components/products/product-thumb'
import LoadFailed from '@/components/states/load-failed'
import RowMenu from '@/components/table/row-menu'
import { warrantyLengthContent } from '@/data/aftercare-settings'
import { warrantyDetailContent } from '@/data/warranty-claims'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import { warrantyTermText } from '@/lib/warranty-term'
import SettingsTable from './settings-table'
import SettingsTableCell from './settings-table-cell'
import SettingsTableRow from './settings-table-row'
import WarrantyLengthDialog, { type WarrantyRule } from './warranty-length-dialog'

/** Settings → Returns → Warranty length: the brands and products that are not on the usual one. */
export default function WarrantyLengthPage() {
  // Hooks
  const copy = useCopy(warrantyLengthContent)
  const { cover } = useCopy(warrantyDetailContent)
  const [editing, setEditing] = useState<WarrantyRule | 'new' | null>(null)
  const [removing, setRemoving] = useState<WarrantyRule | null>(null)
  const { data, failed, retry } = useLoad(async () => {
    const [list, policy] = await Promise.all([
      api.aftercare.listWarrantyRules(),
      api.returns.policy(),
    ])
    return { ...list, usual: policy.warranty }
  })

  // Helpers
  const nameOf = (r: WarrantyRule) => r.brand ?? r.productTitle ?? copy.gone

  // Event handlers
  const handleSaved = () => {
    setEditing(null)
    retry()
  }
  const handleRemove = async () => {
    if (!removing) return
    try {
      await api.aftercare.deleteWarrantyRule({ id: removing.id })
      toast.success(copy.removed)
      setRemoving(null)
      retry()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    }
  }

  // Early returns
  if (!data) {
    return failed ? <LoadFailed failed={failed} onRetry={retry} /> : <SectionPageSkeleton />
  }

  // Render logic
  const c = copy.columns

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={copy.title}
        subtitle={copy.subtitle(warrantyTermText(data.usual, cover.units, copy.noWarranty))}
        back={{ label: copy.back, href: routes.settings.returns() }}
        actions={
          <Button onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" />
            {copy.add}
          </Button>
        }
      />
      {data.rules.length === 0 ? (
        <EmptyState variant="page" heading={copy.empty} body={copy.emptyBody} />
      ) : (
        <>
          <SettingsTable
            columns={[
              { label: c.applies },
              { label: c.type, className: 'hidden sm:table-cell' },
              { label: c.warranty },
              { label: c.serial, className: 'hidden md:table-cell' },
            ]}
            actions
          >
            {data.rules.map((r) => (
              <SettingsTableRow key={r.id}>
                <SettingsTableCell>
                  <span className="flex items-center gap-3 font-medium text-ink-strong">
                    {r.kind === 'product' ? <ProductThumb url={r.imageUrl} /> : null}
                    <span className="line-clamp-2 whitespace-normal">{nameOf(r)}</span>
                  </span>
                </SettingsTableCell>
                <SettingsTableCell className="hidden sm:table-cell">
                  {copy.types[r.kind]}
                </SettingsTableCell>
                <SettingsTableCell>
                  {warrantyTermText(r, cover.units, copy.noWarranty)}
                </SettingsTableCell>
                <SettingsTableCell className="hidden text-muted-foreground md:table-cell">
                  {r.askSerial ? copy.asked : copy.notAsked}
                </SettingsTableCell>
                <SettingsTableCell className="text-right">
                  <RowMenu
                    items={[
                      { label: copy.edit, icon: Pencil, onSelect: () => setEditing(r) },
                      {
                        label: copy.remove,
                        icon: Trash2,
                        destructive: true,
                        onSelect: () => setRemoving(r),
                      },
                    ]}
                  />
                </SettingsTableCell>
              </SettingsTableRow>
            ))}
          </SettingsTable>
          <p className="text-caption text-muted-foreground">{copy.both}</p>
        </>
      )}
      {editing ? (
        <WarrantyLengthDialog
          rule={editing === 'new' ? null : editing}
          brands={data.brands}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
        />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={removing !== null}
        onOpenChange={() => setRemoving(null)}
        title={removing ? copy.removeTitle(nameOf(removing)) : ''}
        body={copy.removeBody}
        confirmLabel={copy.remove}
        onConfirm={handleRemove}
      />
    </div>
  )
}
