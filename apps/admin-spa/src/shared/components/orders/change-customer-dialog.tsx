'use client'

import { shippingAddressSettled } from '@commerce/core/order-edit-rules'
import { Checkbox } from '@commerce/ui/shadcn/checkbox'
import { Field, FieldDescription, FieldLabel } from '@commerce/ui/shadcn/field'
import { useState } from 'react'
import { toast } from 'sonner'
import CustomerPicker, { type PickedCustomer } from '@/components/customers/customer-picker'
import FormDialog from '@/components/layout/form-dialog'
import { orderCustomerContent } from '@/data/customer-merge'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import type { OrderDetail } from './order-detail-types'

type ChangeCustomerDialogProps = {
  order: OrderDetail
  open: boolean
  onClose: () => void
  onChanged: () => void
}

/**
 * Order page › Customer › "Change customer": move this order to another existing customer, and
 * (ticked by default) use their email, phone and default shipping address on it. Once anything
 * is packed only the email and phone are copied.
 */
export default function ChangeCustomerDialog({
  order,
  open,
  onClose,
  onChanged,
}: ChangeCustomerDialogProps) {
  // Hooks
  const copy = useCopy(orderCustomerContent)
  const [picked, setPicked] = useState<PickedCustomer | null>(null)
  const [saving, setSaving] = useState(false)
  const [copyContact, setCopyContact] = useState(true)

  // Event handlers
  const handleOpenChange = (next: boolean) => {
    if (next) return
    setPicked(null)
    setCopyContact(true)
    onClose()
  }

  const handleSubmit = async () => {
    if (!picked) return
    setSaving(true)
    try {
      await api.orders.changeCustomer({
        orderId: order.id,
        customerId: picked.id,
        copyContact,
      })
      toast.success(copy.done)
      handleOpenChange(false)
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setSaving(false)
    }
  }

  // Render logic
  const current = order.customer
    ? copy.current(order.customer.name || order.email || '')
    : copy.guest
  const pickedName = picked ? picked.name?.trim() || picked.email || '' : ''
  const copyLabel = shippingAddressSettled(order)
    ? copy.copyContactShipped(pickedName)
    : copy.copyContact(pickedName)

  return (
    <FormDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={copy.title}
      description={copy.body}
      submitLabel={copy.confirm}
      cancelLabel={copy.cancel}
      busy={saving}
      submitDisabled={!picked}
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-4">
        <FieldDescription>{current}</FieldDescription>
        <CustomerPicker
          id="order-change-customer"
          exceptId={order.customer?.id}
          value={picked}
          onPick={setPicked}
        />
        {picked ? (
          <Field orientation="horizontal">
            <Checkbox
              id="order-change-customer-copy"
              checked={copyContact}
              onCheckedChange={(v) => setCopyContact(v === true)}
            />
            <div className="flex flex-col gap-1">
              <FieldLabel htmlFor="order-change-customer-copy">{copyLabel}</FieldLabel>
              {copyContact ? null : <FieldDescription>{copy.copyContactOff}</FieldDescription>}
            </div>
          </Field>
        ) : null}
      </div>
    </FormDialog>
  )
}
