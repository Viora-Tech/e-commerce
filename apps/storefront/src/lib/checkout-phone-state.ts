/** SOURCE OF TRUTH: the checkout phone code's rules for the form — WHAT: filling in the last order's address, telling it from what the shopper typed, what may be kept in the browser, and which step the email belongs to / WHY: an address that came with a code must never be written to browser storage, and must go when the number changes */
import { normaliseMobile } from '@commerce/core/account-patterns'
import { type NameFormat, splitFullName } from '@commerce/core/checkout-rules'
import { addressForCountry, type CheckoutFormState } from './checkout-form-state'
import type { CheckoutPhoneSetup } from './checkout-phone-result'
import type { CheckoutFieldKey } from './checkout-validation'

type Saved = NonNullable<NonNullable<CheckoutPhoneSetup['verified']>['saved']>

const ADDRESS_FIELDS = [
  'name',
  'lastName',
  'line1',
  'line2',
  'city',
  'stateCode',
  'pincode',
] as const

/** The form's fields as the last order fills them in. */
export type SavedFields = Pick<
  CheckoutFormState,
  'name' | 'line1' | 'line2' | 'city' | 'stateCode' | 'pincode' | 'email'
> & { lastName: string }

/** Same Indian mobile, however each is written ("+91 98765 43210", "09876543210"). */
export function sameMobile(a: string, b: string): boolean {
  const one = normaliseMobile(a)
  return one !== null && one === normaliseMobile(b)
}

export function savedFields(saved: Saved, nameFormat: NameFormat): SavedFields {
  const parts = nameFormat === 'split' ? splitFullName(saved.name) : null
  return {
    name: parts ? parts.first : saved.name,
    lastName: parts ? parts.last : '',
    line1: saved.line1,
    line2: saved.line2,
    city: saved.city,
    stateCode: saved.stateCode,
    pincode: saved.pincode,
    email: saved.email,
  }
}

/** The form with the last order's address, and its email when it had one. */
export const withSaved = (form: CheckoutFormState, s: SavedFields): CheckoutFormState => ({
  ...form,
  ...s,
  email: s.email || form.email,
  countryCode: 'IN',
  label: '',
})

/** The address on the form is the last order's, untouched. */
export const holdsSavedAddress = (form: CheckoutFormState, s: SavedFields): boolean =>
  ADDRESS_FIELDS.every((k) => (form[k] ?? '') === s[k])

/** The form with an empty address; who is ordering stays. */
export const withoutPlace = (form: CheckoutFormState): CheckoutFormState => ({
  ...form,
  ...addressForCountry('IN'),
  line1: '',
  line2: '',
})

const withoutSavedEmail = (form: CheckoutFormState, s: SavedFields): CheckoutFormState =>
  s.email && form.email === s.email ? { ...form, email: '' } : form

const withoutSaved = (form: CheckoutFormState, s: SavedFields): CheckoutFormState => ({
  ...withoutSavedEmail(withoutPlace(form), s),
  name: '',
  lastName: '',
})

/**
 * The number changed: what came with the old one goes, even when the shopper corrected it. An
 * address they typed instead (`filled` false) stays; only the old email and name go.
 */
export function forNewNumber(
  form: CheckoutFormState,
  s: SavedFields,
  filled: boolean,
): CheckoutFormState {
  if (filled) return withoutSaved(form, s)
  const rest = withoutSavedEmail(form, s)
  const sameName = form.name === s.name && (form.lastName ?? '') === s.lastName
  return sameName ? { ...rest, name: '', lastName: '' } : rest
}

/**
 * What this browser may keep of the form. The address and email that came with a code are left
 * out while untouched: the server remembers them on the cart. An address the shopper changed is
 * theirs, kept like any typed one.
 */
export function keepInBrowser(
  form: CheckoutFormState,
  s: SavedFields | null,
): { form: CheckoutFormState; leftOut: boolean } {
  if (!s) return { form, leftOut: false }
  const leftOut = holdsSavedAddress(form, s)
  return { form: leftOut ? withoutSaved(form, s) : withoutSavedEmail(form, s), leftOut }
}

/** What the tab's draft keeps of this step. Never the number's address. */
export type PhoneDraft = {
  /** The shopper is past the number: with a code, or without one. */
  passed: boolean
  /** They chose "Use email instead". */
  byEmail: boolean
  /** The address was the last order's, untouched, and left out of the draft. */
  leftOut: boolean
}

export function parsePhoneDraft(raw: unknown): PhoneDraft | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const d = raw as Record<string, unknown>
  return {
    passed: d.passed === true,
    byEmail: d.byEmail === true,
    leftOut: d.leftOut === true,
  }
}

/** The contact step's fields: the email moves to the address step while the number comes first. */
export const contactKeysWith = (
  numberFirst: boolean,
  usual: readonly CheckoutFieldKey[],
): readonly CheckoutFieldKey[] => (numberFirst ? ['phone'] : usual)

/** The order the first wrong field is looked for in, with the email after the address. */
export const orderWith = (numberFirst: boolean, order: CheckoutFieldKey[]): CheckoutFieldKey[] =>
  numberFirst ? [...order.filter((k) => k !== 'email'), 'email'] : order
