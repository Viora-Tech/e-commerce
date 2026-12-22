'use client'

import type { SavedAddress } from '@commerce/core'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import CheckoutSelect from '@/components/checkout/checkout-select'
import { selfServiceContent } from '@/data/order-self-service'
import { ACCOUNT_ERROR } from '@/lib/account-classes'
import { CK_BUTTON_PRIMARY, CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'
import { shopperAddressAction, shopperCancelAction } from '@/lib/self-service-actions'
import AccountSubmit from './account-submit'
import AddressForm from './address-form'

type SelfServiceActionProps = {
  kind: 'cancel' | 'address'
  orderNumber: number
  /** Cancel: at once (unpaid, cash on delivery) or a request staff finish (paid). */
  mode: 'now' | 'request'
  /** A guest's signed order view token (the order status page); null when signed in. */
  viewToken: string | null
  /** Where the parcel goes now, to start the form from. */
  current: Pick<
    SavedAddress,
    'name' | 'phone' | 'line1' | 'line2' | 'city' | 'stateCode' | 'pincode'
  > | null
}

const copy = selfServiceContent

const REASON_OPTIONS: readonly (readonly [string, string])[] = [
  ['', copy.cancel.pick],
  ...Object.entries(copy.cancel.reasons),
]

const startFrom = (a: SelfServiceActionProps['current']): SavedAddress | null =>
  a
    ? {
        ...a,
        id: 'order',
        label: null,
        isDefault: false,
        isDefaultBilling: false,
        businessName: null,
        gstin: null,
      }
    : null

/**
 * The button of one self-service block in the order help panel, opening its form in place:
 * a reason and a confirm for "Cancel order", the account's address form for "Change address".
 * The server checks everything again and answers in plain words.
 */
export default function SelfServiceAction({
  kind,
  orderNumber,
  mode,
  viewToken,
  current,
}: SelfServiceActionProps) {
  // Hooks
  const router = useRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  // Event handlers
  const handleOpen = () => setOpen(true)

  const handleClose = () => setOpen(false)

  const handleNote = (e: React.ChangeEvent<HTMLInputElement>) => setNote(e.target.value)

  const handleCancel = (e: React.FormEvent) => {
    e.preventDefault()
    if (!reason) {
      setError(copy.errors.reason)
      return
    }
    setError(null)
    start(async () => {
      const r = await shopperCancelAction(orderNumber, { reason, note }, viewToken)
      if (!r.ok) {
        setError(r.error)
        return
      }
      setDone(r.kind === 'cancelled' ? copy.cancel.cancelled : copy.cancel.sent)
      setOpen(false)
      router.refresh()
    })
  }

  const handleSaveAddress = async (values: Record<string, unknown>) => {
    const r = await shopperAddressAction(orderNumber, values, viewToken)
    if (r.ok) {
      setDone(copy.address.saved)
      setOpen(false)
      router.refresh()
    }
    return r
  }

  // Early returns
  if (done) {
    return (
      <p className="text-[0.875rem] font-medium leading-snug text-ck-success" role="status">
        {done}
      </p>
    )
  }

  if (!open) {
    return (
      <button type="button" className={`${CK_BUTTON_PRIMARY} h-11! w-full`} onClick={handleOpen}>
        {kind === 'cancel' ? copy.cancel.button : copy.address.button}
      </button>
    )
  }

  if (kind === 'address') {
    return (
      <AddressForm
        address={startFrom(current)}
        defaultChecked={false}
        onDone={handleClose}
        onSave={handleSaveAddress}
        labels={{
          title: copy.address.form,
          save: copy.address.save,
          saving: copy.address.saving,
          cancel: copy.address.back,
        }}
      />
    )
  }

  // Render logic
  return (
    <form onSubmit={handleCancel} className="flex flex-col gap-4">
      <CheckoutSelect
        id={`cancel-reason-${orderNumber}`}
        label={copy.cancel.reason}
        value={reason}
        options={REASON_OPTIONS}
        onChange={setReason}
        required
      />
      <CheckoutField
        id={`cancel-note-${orderNumber}`}
        label={copy.cancel.note}
        value={note}
        onChange={handleNote}
        maxLength={500}
      />
      <p className="text-[0.8125rem] leading-snug text-ck-muted">
        {mode === 'now' ? copy.cancel.now : copy.cancel.request}
      </p>
      {error ? (
        <p className={ACCOUNT_ERROR} role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center">
        <button
          type="button"
          className={`${CK_BUTTON_SECONDARY} h-13! w-full sm:w-auto`}
          onClick={handleClose}
          disabled={pending}
        >
          {copy.cancel.keep}
        </button>
        <div className="sm:ms-auto sm:min-w-[12rem]">
          <AccountSubmit
            label={copy.cancel.confirm}
            pendingLabel={copy.cancel.confirming}
            pending={pending}
          />
        </div>
      </div>
    </form>
  )
}
