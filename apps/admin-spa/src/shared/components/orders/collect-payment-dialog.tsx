'use client'

import { MANUAL_PAYMENT_METHODS, type ManualPaymentMethod } from '@commerce/core/manual-payments'
import { parseRupees } from '@commerce/money'
import { CircleCheck, ExternalLink } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { type FormEvent, useEffect, useState } from 'react'
import { toast } from 'sonner'
import DateField from '@/components/fields/date-field'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import Link from '@/components/layout/link'
import { orderDetailContent } from '@/data/order-detail'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { todayKey } from '@/lib/format-date'
import type { OrderDetail } from './order-detail-types'

type CollectPaymentDialogProps = {
  order: OrderDetail | null
  /** What the shopper still owes, in paise. */
  balancePaise: number
  /** True when the money should come through the gateway rather than be recorded here. */
  gateway: boolean
  payHref: string
  onClose: () => void
  onDone: () => void
}

/** Cash for cash on delivery, UPI for everything else: the most likely answer first. */
function likelyMethod(order: OrderDetail | null): ManualPaymentMethod {
  return order?.paymentMethod === 'cod' ? 'cash' : 'upi'
}

/** Record cash or a bank transfer the merchant took outside the gateway. */
export default function CollectPaymentDialog({
  order,
  balancePaise,
  gateway,
  payHref,
  onClose,
  onDone,
}: CollectPaymentDialogProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)
  const fmt = useFormat()
  // Null until the merchant types: the field shows the full balance, ready to confirm.
  const [amount, setAmount] = useState<string | null>(null)
  const [method, setMethod] = useState<ManualPaymentMethod | null>(null)
  const [reference, setReference] = useState('')
  const [receivedOn, setReceivedOn] = useState('')
  const [busy, setBusy] = useState(false)
  // The customer's store credit, for the Store credit method (null until read, or no customer).
  const [credit, setCredit] = useState<number | null>(null)

  useEffect(() => {
    let live = true
    setCredit(null)
    const id = order?.customer?.id
    if (!id) return
    api.storeCredit
      .get({ customerId: id })
      .then((a) => {
        if (live) setCredit(a.balancePaise)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [order?.customer?.id])

  // Helpers
  const reset = () => {
    setAmount(null)
    setMethod(null)
    setReference('')
    setReceivedOn('')
  }

  // Event handlers
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!order || !valid) return
    setBusy(true)
    try {
      await api.orders.collectPayment({
        orderId: order.id,
        amountPaise: paise,
        paidWith,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        receivedOn: day,
      })
      toast.success(copy.collectDialog.done)
      reset()
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.collectDialog.failed))
    } finally {
      setBusy(false)
    }
  }

  const handleClose = () => {
    reset()
    onClose()
  }

  // Render logic
  const shown = amount ?? String(balancePaise / 100)
  const paise = shown.trim() === '' ? null : parseRupees(shown)
  const paidWith = method ?? likelyMethod(order)
  const day = receivedOn || todayKey()
  const c = copy.collectDialog
  const customerId = order?.customer?.id ?? null
  const byCredit = paidWith === 'store_credit'
  // Store credit pays only from a customer's balance that covers the amount.
  const creditShort = byCredit && (credit === null || (paise !== null && paise > credit))
  const valid = paise !== null && paise > 0 && day <= todayKey() && !creditShort
  // Anything typed or picked: Esc or a click outside asks before dropping it.
  const changed = amount !== null || method !== null || reference.trim() !== '' || receivedOn !== ''

  return (
    <Dialog open={order !== null} onOpenChange={(open) => (!open ? handleClose() : undefined)}>
      {/* A proper width for the amount, method and date row; the default felt cramped (#126). */}
      <DialogContent busy={busy} dirty={changed}>
        <form onSubmit={handleSubmit} className="contents">
          <DialogHeader>
            <DialogTitle>{copy.collectDialog.title}</DialogTitle>
            <DialogDescription>
              {copy.collectDialog.body(fmt.money(balancePaise))}
              {gateway ? ` ${copy.collectDialog.gatewayNote}` : ''}
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor="collect-amount">{copy.collectDialog.amount}</FieldLabel>
            <Input
              id="collect-amount"
              type="number"
              inputMode="decimal"
              min="1"
              step="0.01"
              value={shown}
              onChange={(e) => setAmount(e.target.value)}
              autoFocus
            />
          </Field>
          {/* A dropdown, not a tile per method: the dialog stays short and more methods fit. */}
          <Field>
            <FieldLabel htmlFor="collect-method">{c.how}</FieldLabel>
            <Select
              items={c.methods}
              value={paidWith}
              onValueChange={(v) => v && setMethod(v as ManualPaymentMethod)}
            >
              <SelectTrigger size="lg" id="collect-method" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MANUAL_PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {c.methods[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {byCredit ? (
              <FieldDescription className={creditShort ? 'text-destructive' : undefined}>
                {!customerId
                  ? c.storeCreditNone
                  : credit === null
                    ? null
                    : creditShort
                      ? c.storeCreditShort(fmt.money(credit))
                      : c.storeCreditBalance(fmt.money(credit))}
              </FieldDescription>
            ) : null}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="collect-reference">{c.reference}</FieldLabel>
              <Input
                id="collect-reference"
                className="font-mono"
                value={reference}
                maxLength={80}
                placeholder={c.referencePlaceholder[paidWith]}
                onChange={(e) => setReference(e.target.value)}
              />
              <FieldDescription>{c.referenceHint}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="collect-received">{c.receivedOn}</FieldLabel>
              <DateField
                id="collect-received"
                max={todayKey()}
                value={day}
                onChange={(v) => setReceivedOn(v)}
              />
            </Field>
          </div>
          <DialogFooter>
            {gateway ? (
              <Button
                nativeButton={false}
                type="button"
                variant="outline"
                render={<Link href={payHref} />}
              >
                <ExternalLink aria-hidden="true" />
                {copy.collectDialog.openPayPage}
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={handleClose} disabled={busy}>
              {copy.collectDialog.cancel}
            </Button>
            <Button loading={busy} type="submit" disabled={!valid || busy}>
              <CircleCheck aria-hidden="true" />
              {copy.collectDialog.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
