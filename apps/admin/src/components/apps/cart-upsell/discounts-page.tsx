'use client'

import { Plus } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import SectionHead from '@/components/layout/section-head'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellDiscountsContent } from '@/data/cart-upsell-discounts'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import DiscountCombosCard from './discount-combos-card'
import DiscountListTable, { type AppDiscountListRow } from './discount-list-table'

const HOME = '/apps/cart-upsell'
const NEW = `${HOME}/discounts/new`

/**
 * Upcart's Discounts page: Create discount top right; Live discounts and Draft discounts (each
 * a table, or a dashed empty card); then Discount combinations for every app discount.
 */
export default function CartUpsellDiscountsPage() {
  // Hooks
  const copy = useCopy(cartUpsellDiscountsContent)
  const state = useLoad(() => api.cartUpsell.discounts())
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<AppDiscountListRow | null>(null)

  // Helpers
  const section = (kind: 'live' | 'drafts', rows: AppDiscountListRow[]) => (
    <section className="flex flex-col gap-3">
      <SectionHead
        title={
          <span className="flex items-center gap-2">
            {kind === 'live' ? (
              <span aria-hidden className="size-2 rounded-full bg-success" />
            ) : null}
            {copy[kind].title}
          </span>
        }
      />
      {rows.length ? (
        <DiscountListTable
          rows={rows}
          busy={busy}
          onLive={handleLive}
          onDelete={(r) => setDeleting(r)}
        />
      ) : (
        <div className="flex flex-col gap-0.5 rounded-xl border border-dashed border-line bg-muted/40 px-6 py-6">
          <p className="text-body-strong text-ink-strong">{copy[kind].emptyTitle}</p>
          <p className="text-body text-muted-foreground">{copy[kind].emptyBody}</p>
        </div>
      )}
    </section>
  )

  // Event handlers
  const run = async (work: () => Promise<string>) => {
    setBusy(true)
    try {
      toast.success(await work())
      setDeleting(null)
      state.retry()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleLive = (row: AppDiscountListRow, live: boolean) =>
    run(async () => {
      await api.cartUpsell.setDiscountLive({ id: row.id, live })
      return live ? copy.done.published : copy.done.unpublished
    })

  const handleDelete = () =>
    deleting
      ? run(async () => {
          const out = await api.cartUpsell.deleteDiscount({ id: deleting.id })
          return out.outcome === 'disabled' ? copy.done.disabled : copy.done.deleted
        })
      : undefined

  // Early returns
  const header = (
    <PageHeader
      title={copy.title}
      back={{ label: copy.back, href: HOME }}
      actions={
        <Button nativeButton={false} render={<Link href={NEW} />}>
          <Plus aria-hidden />
          {copy.create}
        </Button>
      }
    />
  )
  if (state.failed) {
    return (
      <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
        {header}
        <LoadFailedState
          size="page"
          heading={copy.loadFailed}
          failed={state.failed}
          onRetry={state.retry}
        />
      </div>
    )
  }
  if (!state.data) return <SectionPageSkeleton cards={3} title={copy.title} />

  // Render logic
  const live = state.data.discounts.filter((d) => d.live)
  const drafts = state.data.discounts.filter((d) => !d.live)
  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      {header}
      {section('live', live)}
      {section('drafts', drafts)}
      <DiscountCombosCard initial={state.data.combinesWith} />
      <ConfirmDialog
        tone="destructive"
        open={deleting !== null}
        title={copy.deleteDialog.title(deleting?.title ?? '')}
        body={copy.deleteDialog.body}
        confirmLabel={copy.deleteDialog.confirm}
        busy={busy}
        onOpenChange={(o) => !o && !busy && setDeleting(null)}
        onConfirm={handleDelete}
      />
    </div>
  )
}
