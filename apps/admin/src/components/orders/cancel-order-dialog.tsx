'use client'

import type { OrderCancelReason, RefundOptions, RefundRoute } from '@commerce/core'
import { canStaffCancel } from '@commerce/core/order-edit-rules'
import { CancelCircle } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import { Label } from '@commerce/ui/shadcn/label'
import { RadioGroup, RadioGroupItem } from '@commerce/ui/shadcn/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Skeleton } from '@commerce/ui/shadcn/skeleton'
import { type FormEvent, useEffect, useState } from 'react'
import { toast } from 'sonner'
import StoreCreditExpiryField from '@/components/customers/store-credit-expiry-field'
import DateField from '@/components/fields/date-field'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import InlineState from '@/components/states/inline-state'
import { orderDetailContent } from '@/data/order-detail'
import { orderCancelContent, refundRouteContent } from '@/data/order-edit'
import { storeCreditExpiryContent } from '@/data/store-credit-expiry'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { useStoreCreditReturn } from '@/hooks/use-store-credit-return'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import {
  type CancellationChargeDraft,
  CHARGE_OFF,
  chargeInput,
  previewChargePaise,
} from '@/lib/cancellation-charge'
import CancellationChargeField from './cancellation-charge-field'
import { methodLabel, type OrderDetail } from './order-detail-types'

type CancelOrderDialogProps = {
  /** The order to cancel; null keeps the dialog closed. */
  order: OrderDetail | null
  onClose: () => void
  onDone: () => void
  /** For the dialog opened from an order row, so clicks inside it do not open the order. */
  stopPropagation?: boolean
}

/** Came from another platform (still imported, or taken over): its stock was counted there. */
const wasImported = (o: OrderDetail) => Boolean(o.importedFrom || o.importMeta?.takenOver)

/** Paid outside any gateway (cash on delivery, recorded payments): nothing to send money back through. */
const OFFLINE_PROVIDERS = new Set(['cod', 'manual'])

/**
 * The best refund the order allows: back to the original payment, else recorded by hand. Cash on
 * delivery has no gateway to refund into, so it starts on "recorded by hand", which is what the
 * merchant actually does.
 */
const defaultRoute = (options: RefundOptions): RefundRoute => {
  if (options.refundablePaise <= 0) return 'none'
  const offlineOnly = options.providers.every((p) => OFFLINE_PROVIDERS.has(p))
  return options.original && !offlineOnly ? 'original' : 'manual'
}

/**
 * The order's courier label that can still be cancelled (bought, not picked up, not on a
 * manifest): "Also cancel courier label" offers it (owner, 11 Nov 2026). A tracking number typed
 * by hand has no label and closes with the order.
 */
const liveLabel = (o: OrderDetail) =>
  o.status === 'open' && o.shipment?.labelUrl && o.shipment.cancelBlock === null ? o.shipment : null

/** Placeholder rows for the usual three refund choices (original, store credit, later). */
const REFUND_ROW_SKELETONS = ['first', 'second', 'third'] as const

/** Today in the browser, `yyyy-mm-dd`: store credit cannot expire before it is issued. */
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * "Cancel order", laid out as Shopify's (owner, 2 Nov 2026): how the money goes back first (the
 * original payment, store credit with or without an expiry date, recorded by hand, or later),
 * then the reason, a staff note, and restock / email checkboxes. In the shared dialog shell.
 */
export default function CancelOrderDialog({
  order,
  onClose,
  onDone,
  stopPropagation = false,
}: CancelOrderDialogProps) {
  // Hooks
  const copy = useCopy(orderCancelContent)
  const routeCopy = useCopy(refundRouteContent)
  const detail = useCopy(orderDetailContent)
  const creditCopy = useCopy(storeCreditExpiryContent)
  const fmt = useFormat()
  // Store credit the order was paid with goes back on a cancel: its original last day, pre-filled.
  const creditBack = useStoreCreditReturn(order?.id ?? null)
  const [reasonCode, setReasonCode] = useState<OrderCancelReason>('customer')
  const [reason, setReason] = useState('')
  const [restock, setRestock] = useState(true)
  const [notify, setNotify] = useState(true)
  const [alsoLabel, setAlsoLabel] = useState(true)
  const [options, setOptions] = useState<RefundOptions | null>(null)
  const [route, setRoute] = useState<RefundRoute>('none')
  const [expires, setExpires] = useState(false)
  const [expiresOn, setExpiresOn] = useState('')
  const [backExpiresOn, setBackExpiresOn] = useState('')
  const [charge, setCharge] = useState<CancellationChargeDraft>(CHARGE_OFF)
  const [busy, setBusy] = useState(false)
  const [optionsFailed, setOptionsFailed] = useState(false)
  /** Bumped by Try again when the refund choices did not load. */
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!order) return
    setReasonCode('customer')
    setReason('')
    setRestock(!wasImported(order))
    setNotify(Boolean(order.email))
    setAlsoLabel(true)
    setExpires(false)
    setExpiresOn('')
    setCharge(CHARGE_OFF)
    setOptions(null)
  }, [order])

  // The refund choices; a failure says so with Try again instead of leaving Cancel order off.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt re-runs the read
  useEffect(() => {
    if (!order) return
    let live = true
    setOptionsFailed(false)
    api.orders
      .refundOptions({ orderId: order.id })
      .then((o) => {
        if (!live) return
        setOptions(o)
        setRoute(defaultRoute(o))
      })
      .catch(() => {
        if (live) setOptionsFailed(true)
      })
    return () => {
      live = false
    }
  }, [order, attempt])

  useEffect(() => {
    setBackExpiresOn(creditBack?.expiresOn ?? '')
  }, [creditBack])

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!order || !options) return
    const refund = options.refundablePaise > 0 ? route : 'none'
    setBusy(true)
    try {
      await api.orders.cancel({
        orderId: order.id,
        reasonCode,
        reason: reason.trim() || undefined,
        restock,
        notifyCustomer: notify,
        refund,
        ...(chargeOn ? { cancellationCharge: chargeInput(charge) } : {}),
        ...(label && (alsoLabel || labelRequired) ? { cancelShipmentId: label.id } : {}),
        ...(refund === 'store_credit' && expires && expiresOn
          ? { storeCreditExpiresOn: expiresOn }
          : {}),
        // Empty is staff's "never expires"; sent either way, so the original is not assumed.
        ...(creditBack && creditBack.spentPaise > 0
          ? { returnedCreditExpiresOn: backExpiresOn || null }
          : {}),
      })
      toast.success(copy.done)
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
    }
  }

  // Render logic
  const imported = order ? wasImported(order) : false
  const label = order ? liveLabel(order) : null
  // Everything is packed under the label: the order cannot be cancelled without it.
  const labelRequired = Boolean(label && order && !canStaffCancel(order))
  const reasonItems = Object.entries(copy.reasons).map(([value, label]) => ({ value, label }))
  const amount = options ? fmt.money(options.refundablePaise) : ''
  const via = (options?.providers ?? []).map((p) => methodLabel(p, detail)).join(', ')
  const offlineOnly = (options?.providers ?? []).every((p) => OFFLINE_PROVIDERS.has(p))
  const routes: { id: RefundRoute; label: string; hint: string }[] = options
    ? [
        ...(options.original && !offlineOnly
          ? [
              {
                id: 'original' as const,
                label: routeCopy.original(via),
                hint: routeCopy.amount(amount),
              },
            ]
          : []),
        { id: 'store_credit', label: routeCopy.storeCredit, hint: routeCopy.amount(amount) },
        // By hand only when the money cannot go back by itself (cash on delivery, old gateways).
        ...(!options.original || offlineOnly
          ? [{ id: 'manual' as const, label: routeCopy.manual, hint: routeCopy.manualHint }]
          : []),
        { id: 'none', label: copy.later, hint: copy.laterHint },
      ]
    : []
  // The charge applies only when money goes back now ("Later" keeps everything anyway).
  const canCharge = Boolean(options && options.refundablePaise > 0 && route !== 'none')
  const chargeOn = canCharge && charge.on
  const chargeInvalid =
    chargeOn && previewChargePaise(charge, options?.refundablePaise ?? 0) === null
  const expiryItems = [
    { value: 'never', label: copy.noExpiry },
    { value: 'date', label: copy.addExpiry },
  ]

  return (
    <Dialog open={order !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent
        busy={busy}
        dirty={reason.trim() !== ''}
        onClick={stopPropagation ? (event) => event.stopPropagation() : undefined}
      >
        <form onSubmit={handleSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>{order ? copy.title(order.number) : ''}</DialogTitle>
            <DialogDescription>{copy.body}</DialogDescription>
          </DialogHeader>
          {options && options.refundablePaise > 0 ? (
            <Field>
              <FieldLabel>{copy.refundHeading}</FieldLabel>
              <RadioGroup
                value={route}
                onValueChange={(v) => setRoute(v as RefundRoute)}
                className="flex flex-col gap-2"
              >
                {routes.map((r) => (
                  <div
                    key={r.id}
                    className="rounded-lg border border-border px-3 py-2.5 has-data-checked:border-primary"
                  >
                    <label htmlFor={`cancel-refund-${r.id}`} className="flex items-start gap-3">
                      <RadioGroupItem
                        id={`cancel-refund-${r.id}`}
                        value={r.id}
                        className="mt-0.5"
                      />
                      <span className="flex flex-col gap-0.5 text-body">
                        <span className="text-ink-strong">{r.label}</span>
                        <span className="text-caption text-muted-foreground">{r.hint}</span>
                      </span>
                    </label>
                    {/* Shopify's store credit choice: no expiry, or a last day picked here. */}
                    {r.id === 'store_credit' && route === 'store_credit' ? (
                      <div className="mt-2 flex flex-col gap-2 pl-7 sm:flex-row sm:items-center">
                        <Select
                          items={expiryItems}
                          value={expires ? 'date' : 'never'}
                          onValueChange={(v) => setExpires(v === 'date')}
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-full sm:w-44"
                            aria-label={copy.expiryLabel}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {expiryItems.map((i) => (
                              <SelectItem key={i.value} value={i.value}>
                                {i.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {expires ? (
                          <DateField
                            value={expiresOn}
                            onChange={setExpiresOn}
                            min={today()}
                            aria-label={copy.expiryLabel}
                            className="w-full sm:w-44"
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </RadioGroup>
              {!options.original ? (
                <FieldDescription>{routeCopy.unavailable}</FieldDescription>
              ) : null}
              {canCharge ? (
                <CancellationChargeField
                  value={charge}
                  onChange={setCharge}
                  refundablePaise={options.refundablePaise}
                  disabled={busy}
                />
              ) : null}
            </Field>
          ) : options ? (
            <p className="text-body text-muted-foreground">{copy.nothingToRefund}</p>
          ) : optionsFailed ? (
            <InlineState
              kind="error"
              body={copy.optionsFailed}
              onRetry={() => setAttempt((n) => n + 1)}
            />
          ) : (
            // The refund choices' place while they load, so the fields below do not jump.
            <Field aria-busy="true">
              <FieldLabel>{copy.refundHeading}</FieldLabel>
              <div className="flex flex-col gap-2">
                {REFUND_ROW_SKELETONS.map((key) => (
                  <Skeleton key={key} className="h-15 w-full rounded-lg" />
                ))}
              </div>
            </Field>
          )}
          {creditBack && creditBack.pointsPaise > 0 ? (
            <p className="text-body text-muted-foreground">
              {creditCopy.points(fmt.money(creditBack.pointsPaise))}
            </p>
          ) : null}
          {creditBack && creditBack.spentPaise > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="text-body text-muted-foreground">
                {creditCopy.returned(fmt.money(creditBack.spentPaise))}
              </p>
              <StoreCreditExpiryField
                id="cancel-credit-back-expires"
                value={backExpiresOn}
                onChange={setBackExpiresOn}
                originalDay={creditBack.expiresOn}
              />
            </div>
          ) : null}
          <Field>
            <FieldLabel htmlFor="cancel-reason-code">{copy.reason}</FieldLabel>
            <Select
              items={reasonItems}
              value={reasonCode}
              onValueChange={(v) => v && setReasonCode(v as OrderCancelReason)}
            >
              <SelectTrigger id="cancel-reason-code" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {reasonItems.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="cancel-reason">{copy.note}</FieldLabel>
            <Input
              id="cancel-reason"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={copy.reasonPlaceholder}
            />
            <FieldDescription>{copy.noteHint}</FieldDescription>
          </Field>
          <div className="flex flex-col gap-2">
            <Label htmlFor="cancel-restock" className="flex items-center gap-2 font-normal">
              <Checkbox
                id="cancel-restock"
                checked={restock}
                onCheckedChange={(v) => setRestock(v === true)}
              />
              {copy.restock}
            </Label>
            {imported ? <FieldDescription>{copy.restockImported}</FieldDescription> : null}
            <Label htmlFor="cancel-notify" className="flex items-center gap-2 font-normal">
              <Checkbox
                id="cancel-notify"
                checked={notify}
                disabled={!order?.email}
                onCheckedChange={(v) => setNotify(v === true)}
              />
              {copy.notify}
            </Label>
            {label ? (
              <>
                <Label htmlFor="cancel-label" className="flex items-center gap-2 font-normal">
                  <Checkbox
                    id="cancel-label"
                    checked={alsoLabel || labelRequired}
                    disabled={labelRequired}
                    onCheckedChange={(v) => setAlsoLabel(v === true)}
                  />
                  {copy.cancelLabel(label.waybill)}
                </Label>
                <FieldDescription>
                  {labelRequired ? copy.cancelLabelRequired : copy.cancelLabelHint}
                </FieldDescription>
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {copy.keep}
            </Button>
            <Button
              loading={busy}
              type="submit"
              variant="destructive"
              disabled={
                busy ||
                !options ||
                !creditBack ||
                chargeInvalid ||
                (route === 'store_credit' && expires && !expiresOn)
              }
            >
              <CancelCircle aria-hidden="true" />
              {copy.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
