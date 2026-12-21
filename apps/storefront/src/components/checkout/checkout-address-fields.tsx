'use client'

import { ADDRESS_LABELS } from '@commerce/core/account-patterns'
import {
  type CheckoutFields,
  stateForPincode,
  stateMatchesPincode,
} from '@commerce/core/checkout-rules'
import { useRef, useState, useTransition } from 'react'
import CheckoutField from '@/components/checkout/checkout-field'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import CheckoutNameFields from '@/components/checkout/checkout-name-fields'
import CheckoutSelect from '@/components/checkout/checkout-select'
import { type CheckoutCopy, checkoutContent as content } from '@/data/checkout'
import { INDIAN_STATES } from '@/data/indian-states'
import { CK_LABEL } from '@/lib/checkout-classes'
import { type CheckoutFieldErrors, cleanPincode, fieldId } from '@/lib/checkout-validation'
import { lookupPincodeAction, type PincodePlaceView } from '@/lib/pincode-actions'

type AddressKey = 'name' | 'lastName' | 'businessName' | 'line1' | 'line2' | 'city'
type LeaveKey =
  | 'name'
  | 'lastName'
  | 'businessName'
  | 'line1'
  | 'line2'
  | 'city'
  | 'pincode'
  | 'stateCode'

type CheckoutAddressFieldsProps = {
  values: Record<Exclude<AddressKey, 'lastName'> | 'stateCode' | 'pincode' | 'label', string> & {
    lastName?: string | undefined
  }
  errors: CheckoutFieldErrors
  /** Settings → Checkout → Form fields (#154): name format, company name, address line 2. */
  fields: CheckoutFields
  /** The checkout's words, with the store's own wording over ours (#158). */
  copy: CheckoutCopy
  digitalOnly: boolean
  /** "Thu, 29 Oct": when the picked option arrives at this PIN code; null until quoted. */
  deliveryBy: string | null
  /** Why the courier cannot deliver here (shown in Shipping too), or null. */
  unserviceable: string | null
  checking: boolean
  /** Signed-in shoppers tag the address Home, Office or Other for their address book. */
  onLabel?: ((label: string) => void) | null
  onField: (key: AddressKey) => (e: React.ChangeEvent<HTMLInputElement>) => void
  onLeave: (key: LeaveKey) => void
  onPincode: (pincode: string) => void
  onState: (stateCode: string) => void
  /** City and state found for the PIN code; the shopper can still change both. */
  onPlace: (place: PincodePlaceView, pincode: string) => void
  /** The city and state for the PIN code in the field are being looked up, or no longer are. */
  onFinding: (finding: boolean) => void
}

const tags = content.addressBook.tags
const isFullPincode = (v: string) => /^[1-9]\d{5}$/.test(cleanPincode(v))
const stateName = (code: string) => INDIAN_STATES.find(([c]) => c === code)?.[1] ?? code

/**
 * The Delivery card's fields, PIN code first (design): six digits fill in the city and state
 * (still editable, soft grey with a brief highlight as they land) and a green line beside the
 * PIN code says where and by when ("Gurugram, Haryana · by Thu, 29 Oct"), rising in over
 * 200ms. Then the name, the street and the landmark. Saved addresses are cards around this
 * form (`checkout-address-book.tsx`).
 */
export default function CheckoutAddressFields({
  values,
  errors,
  fields,
  copy,
  digitalOnly,
  deliveryBy,
  unserviceable,
  checking,
  onLabel = null,
  onField,
  onLeave,
  onPincode,
  onState,
  onPlace,
  onFinding,
}: CheckoutAddressFieldsProps) {
  // Hooks
  const [finding, startFind] = useTransition()
  /** The PIN code the city and state were filled in for, so the highlight follows it. */
  const [filledFor, setFilledFor] = useState<string | null>(null)
  const latest = useRef('')

  // Event handlers
  const handlePincode = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pincode = e.target.value
    latest.current = pincode
    setFilledFor(null)
    onPincode(pincode)
    const full = !digitalOnly && isFullPincode(pincode)
    onFinding(full)
    if (!full) return
    startFind(async () => {
      // No answer: the shopper types the city and state.
      const place = await lookupPincodeAction(cleanPincode(pincode)).catch(() => null)
      // A slower answer for a PIN code the shopper has since changed is dropped.
      if (latest.current !== pincode) return
      onFinding(false)
      if (!place) return
      setFilledFor(cleanPincode(pincode))
      onPlace(place, pincode)
    })
  }

  // Render logic
  const f = copy.fields
  const line2Required = fields.line2 === 'required'
  const busy = finding || checking
  const full = isFullPincode(values.pincode)
  const filled = filledFor !== null && filledFor === cleanPincode(values.pincode)
  /* The hint names a state only when it can be right for the PIN code: a form still on its
     default state (Haryana) beside a Jaipur PIN said "Jaipur, Haryana" and then failed the
     state check. The prefix's own state is named instead, else just the city. */
  const pin = cleanPincode(values.pincode)
  const hintState =
    values.stateCode && stateMatchesPincode(pin, values.stateCode)
      ? values.stateCode
      : stateForPincode(pin)
  const place =
    full && values.city.trim() && hintState
      ? { city: values.city.trim(), state: stateName(hintState) }
      : null
  const status: { text: string; tone: 'ok' | 'busy' | 'bad' } | null =
    digitalOnly || errors.pincode || !full
      ? null
      : busy
        ? { text: content.pincodeFirst.finding, tone: 'busy' }
        : unserviceable
          ? { text: unserviceable, tone: 'bad' }
          : place
            ? {
                text: deliveryBy
                  ? content.pincodeFirst.foundBy(place.city, place.state, deliveryBy)
                  : content.pincodeFirst.found(place.city, place.state),
                tone: 'ok',
              }
            : null

  return (
    <div className="flex flex-col gap-4">
      {digitalOnly ? (
        <p className="text-[0.8125rem] text-ck-muted">{content.giftCardDelivery}</p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
        <CheckoutField
          id={fieldId('pincode')}
          label={f.pincode}
          required
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={7}
          placeholder={f.pincodePlaceholder}
          value={values.pincode}
          onChange={handlePincode}
          onBlur={() => onLeave('pincode')}
          error={errors.pincode}
          trailing={
            busy ? (
              <CheckoutIcon
                name="spinner"
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            ) : null
          }
        />
        <div
          aria-live="polite"
          className="-mt-1 empty:hidden sm:mt-0 sm:flex sm:h-13 sm:items-center"
        >
          {status ? (
            <p
              key={status.text}
              className={`flex items-center gap-1.5 text-[0.75rem] font-medium transition-[opacity,translate] duration-200 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0 sm:text-[0.8125rem] ${status.tone === 'ok' ? 'text-ck-success' : status.tone === 'bad' ? 'text-ck-danger' : 'text-ck-muted'}`}
            >
              <CheckoutIcon
                name={status.tone === 'ok' ? 'check' : status.tone === 'bad' ? 'alert' : 'truck'}
                className="size-3.5 shrink-0 sm:size-4"
              />
              {status.text}
            </p>
          ) : null}
        </div>
      </div>
      <CheckoutNameFields
        values={values}
        errors={errors}
        fields={fields}
        copy={copy}
        onField={onField}
        onLeave={onLeave}
      />
      <CheckoutField
        id={fieldId('line1')}
        label={f.line1}
        required
        autoComplete="address-line1"
        placeholder={f.line1Placeholder}
        value={values.line1}
        onChange={onField('line1')}
        onBlur={() => onLeave('line1')}
        error={errors.line1}
      />
      <div
        className={`grid grid-cols-2 gap-3 sm:gap-4 ${fields.line2 === 'hidden' ? '' : 'sm:grid-cols-3'}`}
      >
        {fields.line2 === 'hidden' ? null : (
          <div className="col-span-2 sm:col-span-1">
            <CheckoutField
              id={fieldId('line2')}
              label={line2Required ? f.line2Required : f.line2}
              required={line2Required}
              autoComplete="address-line2"
              placeholder={f.line2Placeholder}
              value={values.line2}
              onChange={onField('line2')}
              onBlur={() => onLeave('line2')}
              error={errors.line2}
            />
          </div>
        )}
        <CheckoutField
          id={fieldId('city')}
          label={f.city}
          required
          autoComplete="address-level2"
          value={values.city}
          onChange={onField('city')}
          onBlur={() => onLeave('city')}
          error={errors.city}
          filled={filled}
        />
        <CheckoutSelect
          id={fieldId('stateCode')}
          label={f.state}
          required
          value={values.stateCode}
          options={INDIAN_STATES}
          autoComplete="address-level1"
          onChange={onState}
          onBlur={() => onLeave('stateCode')}
          error={errors.stateCode}
          filled={filled}
        />
      </div>
      {onLabel && !digitalOnly ? (
        <fieldset className="flex flex-col gap-2 border-0! p-0!">
          <legend className={`${CK_LABEL} mb-2!`}>{content.addressBook.tagLegend}</legend>
          <div className="flex flex-wrap gap-2">
            {ADDRESS_LABELS.map((tag) => (
              <label
                key={tag}
                className="cursor-pointer rounded-full border border-ck-line bg-ck-field px-3.5 py-1.5 text-[0.8125rem] font-medium text-ck-ink transition-[border-color,background-color] duration-150 ease-out hover:border-ck-muted/50 has-[:checked]:border-ck-accent has-[:checked]:bg-ck-accent-soft has-[:focus-visible]:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none"
              >
                <input
                  type="radio"
                  name="checkout-address-label"
                  value={tag}
                  checked={values.label === tag}
                  onChange={() => onLabel(tag)}
                  className="sr-only"
                />
                {tags[tag]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  )
}
