'use client'

import { normaliseMobile } from '@commerce/core/account-patterns'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import SavedAddressCard from '@/components/checkout/saved-address-card'
import { fullNameOf } from '@/lib/checkout-form-state'
import { phoneCopy } from '@/lib/checkout-phone-copy'
import { bringIntoView } from '@/lib/checkout-scroll'
import { fieldId } from '@/lib/checkout-validation'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type LastAddressProps = {
  ck: CheckoutFormModel
  /** The courier's word on it ("Delivers to 560038"), or null while asking. */
  status: { text: string; ok: boolean } | null
}

/** The form takes the card's place: the shopper goes on from its first field. */
const toForm = () => requestAnimationFrame(() => bringIntoView(fieldId('pincode')))

/**
 * "Deliver to this address?": the one address a right phone code fills in, from the shopper's
 * last order in this shop. The pencil corrects it in the form; Change address starts empty.
 */
export default function LastAddress({ ck, status }: LastAddressProps) {
  // Event handlers
  const handleEdit = () => {
    ck.phone.edit()
    toForm()
  }
  const handleChange = () => {
    ck.phone.change()
    toForm()
  }

  // Render logic
  const copy = phoneCopy(ck.phone.setup?.locale).saved
  const { form } = ck

  return (
    <div className="flex flex-col gap-3">
      <SavedAddressCard
        address={{
          id: 'last-order',
          name: fullNameOf(form),
          phone: normaliseMobile(form.phone) ?? '',
          line1: form.line1,
          line2: form.line2 || null,
          city: form.city,
          stateCode: form.stateCode,
          pincode: form.pincode,
          label: null,
          isDefault: true,
          isDefaultBilling: false,
          businessName: null,
          gstin: null,
        }}
        checked
        status={status}
        busy={false}
        onSelect={() => undefined}
        onEdit={handleEdit}
      />
      <button
        type="button"
        onClick={handleChange}
        className="flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-ck border! border-dashed! border-ck-line-strong! bg-transparent! text-[0.9375rem] font-semibold text-ck-ink outline-none transition-colors duration-150 hover:border-ck-muted/60 hover:bg-ck-field! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none"
      >
        <CheckoutIcon name="plus" className="size-4" />
        {copy.change}
      </button>
    </div>
  )
}
