'use client'

import { parseRupees } from '@commerce/money'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useState } from 'react'
import { toast } from 'sonner'
import DateField from '@/components/fields/date-field'
import MoneyInput from '@/components/fields/money-input'
import FormDialog from '@/components/layout/form-dialog'
import { orderReplacementContent } from '@/data/order-replacement'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { todayKey } from '@/lib/format-date'
import OldOrderPicker, { type OldOrder } from './old-order-picker'
import { replacementNumber } from './replacement-lines'
import type { ReplacementView } from './use-order-replacement'

type ReplacementDialogProps = {
  /** The order the dialog was opened on: the replacement, when nothing is linked yet. */
  orderId: string
  /** The link being edited; null to mark a new one. */
  view: ReplacementView | null
  onClose: () => void
  onDone: () => void
}

type ItemState = ReplacementView['link']['itemState']

const ITEM_STATES = ['waiting', 'received', 'not_returning'] as const satisfies ItemState[]

/** The fields as they are saved; a new link starts empty, with the item not back yet. */
const savedForm = (link: ReplacementView['link'] | undefined) => ({
  credit: link?.supplierCreditPaise != null ? String(link.supplierCreditPaise / 100) : '',
  itemState: link?.itemState ?? ('waiting' as ItemState),
  receivedOn: link?.itemReceivedOn ?? todayKey(),
  reason: link?.reason ?? '',
})

/** The typed credit in paise: null when left empty, undefined when it is not an amount. */
function creditPaise(typed: string): number | null | undefined {
  if (typed.trim() === '') return null
  const paise = parseRupees(typed)
  return paise === null || paise < 0 ? undefined : paise
}

/**
 * "Mark as replacement" and "Edit replacement": the old order, the company's credit, whether the
 * faulty item is back and a reason. Mounted only while open, so it always starts from what is saved.
 */
export default function ReplacementDialog({
  orderId,
  view,
  onClose,
  onDone,
}: ReplacementDialogProps) {
  // Hooks
  const { dialog: copy, itemState: stateNames } = useCopy(orderReplacementContent)
  const [old, setOld] = useState<OldOrder | null>(null)
  const [form, setForm] = useState(() => savedForm(view?.link))

  // Helpers
  const change = (part: Partial<typeof form>) => setForm((f) => ({ ...f, ...part }))

  // Event handlers
  const handleSubmit = async () => {
    const details = {
      reason: form.reason.trim() || null,
      supplierCreditPaise: creditPaise(form.credit) ?? null,
      itemState: form.itemState,
      itemReceivedOn: form.itemState === 'received' ? form.receivedOn : null,
    }
    try {
      if (view) {
        await api.orders.updateReplacement({ orderId: view.link.orderId, ...details })
        toast.success(copy.saved)
      } else if (old) {
        const pair = { orderId, replacesOrderId: old.id }
        const done = await api.orders.markReplacement({ ...pair, ...details })
        toast.success(copy.marked(done.number, done.replacesNumber))
      }
      onClose()
      onDone()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  const link = view?.link
  const { credit, itemState, receivedOn, reason } = form
  const creditInvalid = creditPaise(credit) === undefined
  const states = ITEM_STATES.map((value) => ({ value, label: stateNames[value] }))
  const ready =
    (link !== undefined || old !== null) &&
    !creditInvalid &&
    (itemState !== 'received' || receivedOn !== '')

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={link ? copy.titleEdit : copy.title}
      description={
        link
          ? copy.bodyEdit(
              replacementNumber(view, link.orderId),
              replacementNumber(view, link.replacesOrderId),
            )
          : copy.body
      }
      submitLabel={link ? copy.save : copy.confirm}
      cancelLabel={copy.cancel}
      submitDisabled={!ready}
      onSubmit={handleSubmit}
    >
      {link ? null : <OldOrderPicker orderId={orderId} value={old} onPick={setOld} />}
      <Field data-invalid={creditInvalid || undefined}>
        <FieldLabel htmlFor="replacement-credit">{copy.credit}</FieldLabel>
        <MoneyInput
          id="replacement-credit"
          value={credit}
          onChange={(v) => change({ credit: v })}
          invalid={creditInvalid}
        />
        {creditInvalid ? (
          <FieldError>{copy.creditInvalid}</FieldError>
        ) : (
          <FieldDescription>{copy.creditHint}</FieldDescription>
        )}
      </Field>
      <Field>
        <FieldLabel htmlFor="replacement-item-state">{copy.itemBack}</FieldLabel>
        <Select
          items={states}
          value={itemState}
          onValueChange={(v) => v && change({ itemState: v as ItemState })}
        >
          <SelectTrigger id="replacement-item-state" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {states.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {itemState === 'received' ? (
        <Field>
          <FieldLabel htmlFor="replacement-received-on">{copy.receivedOn}</FieldLabel>
          <DateField
            id="replacement-received-on"
            value={receivedOn}
            onChange={(v) => change({ receivedOn: v })}
            max={todayKey()}
          />
        </Field>
      ) : null}
      <Field>
        <FieldLabel htmlFor="replacement-reason">{copy.reason}</FieldLabel>
        <Textarea
          id="replacement-reason"
          rows={2}
          maxLength={500}
          placeholder={copy.reasonPlaceholder}
          value={reason}
          onChange={(e) => change({ reason: e.target.value })}
        />
      </Field>
    </FormDialog>
  )
}
