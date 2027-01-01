'use client'

import { permissions } from '@commerce/core/permissions'
import { QUANTITY_BREAKS_MANAGER } from '@commerce/core/quantity-breaks'
import { BadgePercent, Copy, Pause, Play, Save, Trash2 } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import SaveErrorAlert from '@/components/approvals/save-error-alert'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import PageHeader from '@/components/layout/page-header'
import ProoflyDetailPage from '@/components/layout/proofly-detail-page'
import SaveBar from '@/components/layout/save-bar'
import StatusChip from '@/components/layout/status-chip'
import { discountFormContent, discountsContent } from '@/data/discounts'
import { useCopy } from '@/hooks/use-copy'
import { usePermissions } from '@/hooks/use-permissions'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import { routes } from '@/lib/routes'
import BxgyCard from './bxgy-card'
import CombinationsCard from './combinations-card'
import CombosCard from './combos-card'
import DatesCard from './dates-card'
import DiscountStatusCard from './discount-status-card'
import EligibilityCard from './eligibility-card'
import { formErrors, toInput } from './form-input'
import { type DiscountFormState, emptyForm, fromDiscount, type LoadedDiscount } from './form-state'
import MethodCard from './method-card'
import MinimumCard from './minimum-card'
import ShippingCard from './shipping-card'
import SummaryCard from './summary-card'
import UsageCard from './usage-card'
import UsageStatsCard from './usage-stats-card'
import ValueCard from './value-card'

type DiscountFormProps = {
  discount: LoadedDiscount | null
  /** A new discount opened from a segment's page: only its customers (audit #182). */
  segmentId?: string | null | undefined
}

function initialForm(
  discount: LoadedDiscount | null,
  segmentId?: string | null,
): DiscountFormState {
  if (discount) return fromDiscount(discount)
  const blank = emptyForm()
  return segmentId ? { ...blank, eligibility: 'segments', segmentIds: [segmentId] } : blank
}

export default function DiscountForm({ discount, segmentId = null }: DiscountFormProps) {
  // Hooks
  const copy = useCopy(discountFormContent)
  const list = useCopy(discountsContent)
  const router = useRouter()
  const { hasPermission } = usePermissions()
  const [form, setForm] = useState<DiscountFormState>(() => initialForm(discount, segmentId))
  const [saved, setSaved] = useState(() => JSON.stringify(initialForm(discount, segmentId)))
  /** Which header action is running, so only its button spins (the others wait, dimmed). */
  const [pending, setPending] = useState<'save' | 'status' | 'duplicate' | 'delete' | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [attempted, setAttempted] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [confirmPause, setConfirmPause] = useState(false)

  // Helpers
  const patch = (p: Partial<DiscountFormState>) => setForm((f) => ({ ...f, ...p }))

  // Event handlers
  const handleSave = async () => {
    if (pending) return
    setAttempted(true)
    if (Object.keys(formErrors(form, copy.errors)).length) return
    setPending('save')
    setServerError(null)
    try {
      const data = toInput(form)
      const result = discount
        ? await api.discounts.update({ id: discount.id, data })
        : await api.discounts.create(data)
      if (!result) throw new Error(copy.toasts.failed)
      toast.success(discount ? copy.toasts.saved : copy.toasts.created)
      if (!discount) {
        router.replace(routes.discounts.detail(result.id))
      } else {
        const fresh = await api.discounts.get({ id: discount.id })
        if (fresh) {
          const next = fromDiscount(fresh)
          setForm(next)
          setSaved(JSON.stringify(next))
        }
        router.refresh()
      }
    } catch (err) {
      setServerError(errorText(err, copy.toasts.failed))
    } finally {
      setPending(null)
    }
  }

  const handleDiscard = () => {
    setForm(initialForm(discount))
    setAttempted(false)
    setServerError(null)
  }

  const handleStatus = async (status: 'active' | 'disabled') => {
    if (!discount) return
    setPending('status')
    setServerError(null)
    try {
      const result = await api.discounts.toggle({ id: discount.id, status })
      if (!result) throw new Error(copy.toasts.failed)
      setForm((f) => ({ ...f, status }))
      setSaved((raw) => JSON.stringify({ ...JSON.parse(raw), status }))
      toast.success(status === 'disabled' ? copy.toasts.paused : copy.toasts.resumed)
      router.refresh()
    } catch (err) {
      setServerError(errorText(err, copy.toasts.failed))
    } finally {
      setPending(null)
      setConfirmPause(false)
    }
  }

  const handleDuplicate = async () => {
    if (!discount) return
    setPending('duplicate')
    setServerError(null)
    try {
      const copied = await api.discounts.duplicate({ id: discount.id })
      if (!copied) throw new Error(copy.toasts.failed)
      toast.success(copy.toasts.duplicated)
      router.push(routes.discounts.detail(copied.id))
      router.refresh()
    } catch (err) {
      setServerError(errorText(err, copy.toasts.failed))
    } finally {
      setPending(null)
    }
  }

  const handleRemove = async () => {
    if (!discount) return
    setPending('delete')
    try {
      const result = await api.discounts.delete({ id: discount.id })
      toast.success(result?.outcome === 'deleted' ? copy.toasts.deleted : copy.toasts.disabled)
      router.push(routes.discounts.list())
      router.refresh()
    } catch (err) {
      setServerError(errorText(err, copy.toasts.failed))
      setPending(null)
      setConfirmDelete(false)
    }
  }

  // Render logic
  const busy = pending !== null
  const dirty = JSON.stringify(form) !== saved
  const errors = attempted ? formErrors(form, copy.errors) : {}
  const title = discount ? discount.title : copy.newTitle
  const canWrite = hasPermission(permissions.DISCOUNTS_WRITE)
  const paused = form.status === 'disabled'
  // The app that keeps this discount, and where it is changed.
  const managed =
    discount?.managedBy === QUANTITY_BREAKS_MANAGER
      ? { ...copy.managedDeal, href: routes.apps.page('quantity-breaks', 'deals') }
      : { ...copy.managed, href: routes.apps.page('cart-upsell', 'editor') }

  const summary = discount
    ? `${form.status === 'active' ? list.lifecycle.active : list.lifecycle.disabled} · ${copy.usedTimes(discount.usedCount)}`
    : copy.newSummary

  return (
    <ProoflyDetailPage
      header={
        <>
          <PageHeader
            title={title}
            summary={summary}
            back={{ label: list.title, href: routes.discounts.list() }}
            lead={{ kind: 'icon', node: <BadgePercent aria-hidden="true" /> }}
            badges={
              discount && form.status === 'disabled' ? (
                <StatusChip>{list.lifecycle.disabled}</StatusChip>
              ) : null
            }
            actions={
              discount ? (
                <>
                  {canWrite ? (
                    <Button
                      variant="outline"
                      loading={pending === 'status'}
                      disabled={busy}
                      onClick={paused ? () => handleStatus('active') : () => setConfirmPause(true)}
                    >
                      {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
                      {paused ? copy.pause.resume : copy.pause.action}
                    </Button>
                  ) : null}
                  {canWrite ? (
                    <Button
                      variant="outline"
                      loading={pending === 'duplicate'}
                      disabled={busy}
                      onClick={handleDuplicate}
                    >
                      <Copy />
                      {copy.duplicate.action}
                    </Button>
                  ) : null}
                  {canWrite ? (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 />
                      {copy.delete.action}
                    </Button>
                  ) : null}
                </>
              ) : dirty ? null : (
                <Button onClick={handleSave} loading={pending === 'save'} disabled={busy}>
                  <Save aria-hidden="true" />
                  {copy.saveBar.save}
                </Button>
              )
            }
          />
          {discount?.managedBy ? (
            <p className="rounded-lg border border-line bg-muted px-4 py-3 text-body text-muted-foreground">
              {managed.body}{' '}
              <Link href={managed.href} className="font-medium text-foreground underline">
                {managed.link}
              </Link>
            </p>
          ) : null}
          {serverError || Object.keys(errors).length > 0 ? (
            <SaveErrorAlert
              title={copy.toasts.failed}
              message={serverError ?? copy.toasts.fixHighlighted}
            />
          ) : null}
        </>
      }
      main={
        <>
          {discount ? <UsageStatsCard usage={discount.usage} /> : null}
          <MethodCard
            form={form}
            typeLocked={discount !== null}
            titleError={errors.title}
            codeError={errors.code}
            onChange={patch}
          />
          {form.type === 'products' || form.type === 'order' ? (
            <ValueCard
              form={form}
              valueError={errors.value}
              productsError={errors.products}
              productValuesError={errors.productValues}
              onChange={patch}
            />
          ) : null}
          {form.type === 'bxgy' ? <BxgyCard form={form} errors={errors} onChange={patch} /> : null}
          {form.type === 'combo' ? (
            <CombosCard form={form} error={errors.combos} onChange={patch} />
          ) : null}
          {form.type === 'shipping' ? (
            <ShippingCard form={form} error={errors.states} onChange={patch} />
          ) : null}
          {form.type === 'bxgy' || form.type === 'combo' ? null : (
            <MinimumCard form={form} error={errors.minimum} onChange={patch} />
          )}
          <EligibilityCard form={form} error={errors.eligibility} onChange={patch} />
          <UsageCard form={form} onChange={patch} />
          <CombinationsCard combinesWith={form.combinesWith} onChange={patch} />
          <DatesCard form={form} error={errors.dates} onChange={patch} />
        </>
      }
      side={
        <>
          <DiscountStatusCard status={form.status} onChange={(status) => patch({ status })} />
          <SummaryCard form={form} discount={discount} />
        </>
      }
    >
      <SaveBar
        open={dirty}
        message={copy.saveBar.message}
        saveLabel={copy.saveBar.save}
        discardLabel={copy.saveBar.discard}
        onSave={handleSave}
        onDiscard={handleDiscard}
        saving={pending === 'save'}
      />
      <ConfirmDialog
        open={confirmPause}
        onOpenChange={setConfirmPause}
        title={copy.pause.title(discount?.title ?? '')}
        body={copy.pause.body}
        confirmLabel={copy.pause.confirm}
        cancelLabel={copy.pause.cancel}
        tone="default"
        onConfirm={() => handleStatus('disabled')}
      />
      <ConfirmDialog
        tone="destructive"
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={copy.delete.title(discount?.title ?? '')}
        body={copy.delete.body}
        confirmLabel={copy.delete.confirm}
        cancelLabel={copy.delete.cancel}
        onConfirm={handleRemove}
      />
    </ProoflyDetailPage>
  )
}
