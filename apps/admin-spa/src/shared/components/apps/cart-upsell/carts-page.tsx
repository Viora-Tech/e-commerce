'use client'

import type { DrawerLayout } from '@commerce/core/cart-upsell'
import { ArrowLeftRight } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import LoadFailedState from '@/components/apps/shared/load-failed-state'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import DateRangePicker from '@/components/layout/date-range-picker'
import EmptyState from '@/components/layout/empty-state'
import PageHeader from '@/components/layout/page-header'
import SectionHead from '@/components/layout/section-head'
import SectionPageSkeleton from '@/components/layout/section-page-skeleton'
import { cartUpsellCartsContent } from '@/data/cart-upsell-carts'
import { useCopy } from '@/hooks/use-copy'
import { useLoad } from '@/hooks/use-load'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { type HomeRange, rangeFor } from '@/lib/home-range'
import { rangeInstants } from '@/lib/loyalty-insights'
import { useRouter } from '@/lib/navigation'
import type { CartAction } from './cart-row-actions'
import CartsLiveEmpty from './carts-live-empty'
import CartsTable, { type CartRow } from './carts-table'
import CreateCartMenu from './create-cart-menu'
import CreateTestDialog from './create-test-dialog'
import RenameCartDialog from './rename-cart-dialog'

const HOME = '/apps/cart-upsell'
const PRESETS = ['7d', '30d', 'thisMonth', 'lastMonth', 'thisQuarter', 'custom'] as const

type Dialog =
  | { kind: 'rename' | 'delete' | 'activate'; row: CartRow }
  | { kind: 'test'; cartId: string }
  | null

/**
 * Upcart's All carts: the period picker; Live carts (the live cart, and the test cart while an
 * A/B test runs) with Create test; Draft carts with Create cart (from scratch or a template).
 * Each row shows cart opens, conversion and added revenue for the period and its actions.
 */
export default function CartUpsellCartsPage() {
  // Hooks
  const copy = useCopy(cartUpsellCartsContent)
  const router = useRouter()
  const [range, setRange] = useState<HomeRange>(() => rangeFor('30d'))
  const state = useLoad(() => api.cartUpsell.carts(rangeInstants(range)), [range.from, range.to])
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)

  // Helpers
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      setDialog(null)
      state.retry()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Event handlers
  const handleCreate = (layout: DrawerLayout | null) =>
    run(async () => {
      const name = layout ? copy.create.layouts[layout] : copy.create.newName
      const { id } = await api.cartUpsell.createCart({ name, layout })
      router.push(`${HOME}/editor?cart=${id}`)
    }, copy.done.created)

  const handlePreview = async (row: CartRow) => {
    const tab = window.open('', '_blank')
    try {
      const { url } = await api.cartUpsell.previewLink({ cartId: row.id })
      if (tab) tab.location.href = url
    } catch (err) {
      tab?.close()
      toast.error(errorText(err, copy.failed))
    }
  }

  const handleAction = (action: CartAction, row: CartRow) => {
    if (action === 'edit') return router.push(`${HOME}/editor?cart=${row.id}`)
    if (action === 'preview') return handlePreview(row)
    if (action === 'duplicate') {
      return run(() => api.cartUpsell.duplicateCart({ id: row.id }), copy.done.duplicated)
    }
    if (action === 'deactivate') {
      return run(() => api.cartUpsell.deactivateCart({ id: row.id }), copy.done.deactivated)
    }
    if (action === 'test') return setDialog({ kind: 'test', cartId: row.id })
    setDialog({ kind: action, row })
  }

  const handleStartTest = (input: { cartId: string | null; percent: number }) =>
    run(
      () =>
        api.cartUpsell.createTest({
          percent: input.percent,
          ...(input.cartId ? { cartId: input.cartId } : {}),
        }),
      copy.done.testStarted,
    )

  // Early returns
  const header = (
    <PageHeader
      title={copy.title}
      back={{ label: copy.back, href: HOME }}
      actions={<DateRangePicker range={range} presets={PRESETS} onApply={(r) => setRange(r)} />}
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
  if (!state.data) return <SectionPageSkeleton cards={2} title={copy.title} />

  // Render logic
  const { carts, stats } = state.data
  const live = carts.filter((c) => c.live)
  const drafts = carts.filter((c) => !c.live)
  const testing = live.some((c) => c.role === 'b')
  const canTest = live.some((c) => c.role === 'a') && !testing
  const row = dialog && dialog.kind !== 'test' ? dialog.row : null

  return (
    <div className="mx-auto flex w-full max-w-[60rem] flex-col gap-6">
      {header}
      <section className="flex flex-col gap-3">
        <SectionHead
          title={
            <span className="flex items-center gap-2">
              <span aria-hidden className="size-2 rounded-full bg-success" />
              {copy.live.title}
            </span>
          }
          action={
            <Button
              variant="outline"
              size="sm"
              disabled={!canTest || busy}
              title={
                testing ? copy.live.testRunning : canTest ? undefined : copy.live.createTestOff
              }
              onClick={() => setDialog({ kind: 'test', cartId: '' })}
            >
              <ArrowLeftRight aria-hidden />
              {copy.live.createTest}
            </Button>
          }
        />
        {live.length ? (
          <CartsTable
            rows={live}
            stats={stats}
            kind="live"
            canTest={canTest}
            testing={testing}
            busy={busy}
            onAction={handleAction}
          />
        ) : (
          <CartsLiveEmpty title={copy.live.emptyTitle} body={copy.live.emptyBody} />
        )}
      </section>
      <section className="flex flex-col gap-3">
        <SectionHead
          title={copy.drafts.title}
          action={<CreateCartMenu busy={busy} onCreate={handleCreate} />}
        />
        {drafts.length ? (
          <CartsTable
            rows={drafts}
            stats={stats}
            kind="draft"
            canTest={canTest}
            testing={testing}
            busy={busy}
            onAction={handleAction}
          />
        ) : (
          <EmptyState
            variant="dashed"
            size="sm"
            body={`${copy.drafts.emptyTitle}. ${copy.drafts.emptyBody}`}
          />
        )}
      </section>
      {dialog?.kind === 'rename' && row ? (
        <RenameCartDialog
          open
          onOpenChange={(o) => !o && !busy && setDialog(null)}
          initialName={row.name}
          busy={busy}
          onSave={(name) =>
            run(() => api.cartUpsell.renameCart({ id: row.id, name }), copy.done.renamed)
          }
        />
      ) : null}
      {dialog?.kind === 'test' ? (
        <CreateTestDialog
          open
          onOpenChange={(o) => !o && !busy && setDialog(null)}
          drafts={drafts}
          initialCartId={dialog.cartId}
          busy={busy}
          onStart={handleStartTest}
        />
      ) : null}
      <ConfirmDialog
        tone="destructive"
        open={dialog?.kind === 'delete'}
        title={copy.deleteDialog.title(row?.name ?? '')}
        body={copy.deleteDialog.body}
        confirmLabel={copy.deleteDialog.confirm}
        busy={busy}
        onOpenChange={(o) => !o && !busy && setDialog(null)}
        onConfirm={() =>
          row ? run(() => api.cartUpsell.deleteCart({ id: row.id }), copy.done.deleted) : undefined
        }
      />
      <ConfirmDialog
        tone="default"
        open={dialog?.kind === 'activate'}
        title={copy.activateDialog.title(row?.name ?? '')}
        body={copy.activateDialog.body}
        confirmLabel={copy.activateDialog.confirm}
        busy={busy}
        onOpenChange={(o) => !o && !busy && setDialog(null)}
        onConfirm={() =>
          row
            ? run(() => api.cartUpsell.activateCart({ id: row.id }), copy.done.activated)
            : undefined
        }
      />
    </div>
  )
}
