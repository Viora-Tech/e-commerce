import { abroadAddressErrors, isAbroad } from '@commerce/core/checkout-address'
import { stateForPincode, stateMatchesPincode } from '@commerce/core/checkout-settings'

/**
 * One draft address as the form holds it. India: the GST state code and the 6-digit PIN code.
 * Abroad (`countryCode` not `IN`): `stateCode` is the region (its code where the country's
 * regions are listed, else as typed) and `pincode` the postcode, as checkout stores them.
 */
export type DraftAddressForm = {
  name: string
  line1: string
  line2: string
  city: string
  stateCode: string
  pincode: string
  phone: string
  /** ISO 3166-1 alpha-2; `IN` by default. */
  countryCode: string
}

export const HOME_COUNTRY = 'IN'

export const EMPTY_ADDRESS: DraftAddressForm = {
  name: '',
  line1: '',
  line2: '',
  city: '',
  // Blank, not a guess: the merchant picks it, or the PIN code fills it (#1028).
  stateCode: '',
  pincode: '',
  phone: '',
  countryCode: HOME_COUNTRY,
}

export type AddressRow = {
  name: string
  line1: string
  line2: string | null
  city: string
  stateCode: string
  pincode: string
  phone: string
  /** The snapshot's country (`IN` before international drafts). */
  country?: string | null | undefined
}

/**
 * The state an address should show: its own when the PIN code allows it, else the one state the
 * PIN code belongs to (a saved "Haryana" on a Thane PIN, #1028), else what it had.
 */
export function stateFor(pincode: string, stateCode: string | null | undefined): string {
  const saved = (stateCode ?? '').trim().toUpperCase()
  if (saved && stateMatchesPincode(pincode, saved)) return saved
  return stateForPincode(pincode) ?? saved
}

/** A saved address (an order snapshot or a customer's book entry) as the form's fields. */
export function addressToForm(a: AddressRow): DraftAddressForm {
  const countryCode = (a.country || HOME_COUNTRY).toUpperCase()
  return {
    name: a.name,
    line1: a.line1,
    line2: a.line2 ?? '',
    city: a.city,
    // Abroad the region is kept as stored (its code, or the text typed).
    stateCode: isAbroad(countryCode) ? a.stateCode : stateFor(a.pincode, a.stateCode),
    pincode: a.pincode,
    phone: a.phone,
    countryCode,
  }
}

/** The parts an address needs before an order can ship to it, in form order. */
export type AddressPart = 'name' | 'line1' | 'city' | 'stateCode' | 'pincode' | 'phone'

/** Checkout's words are the server's; the form only needs to know which part is wrong. */
const ANY = { postcode: '-', postcodeInvalid: '-', region: '-', regionInvalid: '-' }

/**
 * What the address still lacks. India: a state and a 6-digit PIN code. Abroad: the region and
 * postcode by checkout's rule for that country (`abroadAddressErrors`). Its phone may be left
 * blank when the customer's phone is filled in: that number is used (#844).
 */
export function missingAddressParts(a: DraftAddressForm, fallbackPhone = ''): AddressPart[] {
  const missing: AddressPart[] = []
  if (!a.name.trim()) missing.push('name')
  if (!a.line1.trim()) missing.push('line1')
  if (!a.city.trim()) missing.push('city')
  if (isAbroad(a.countryCode)) {
    const errors = abroadAddressErrors(
      { countryCode: a.countryCode, stateCode: a.stateCode, pincode: a.pincode },
      ANY,
    )
    if (errors.stateCode) missing.push('stateCode')
    if (errors.pincode) missing.push('pincode')
  } else {
    if (!a.stateCode) missing.push('stateCode')
    if (!/^\d{6}$/.test(a.pincode.trim())) missing.push('pincode')
  }
  if (!a.phone.trim() && !fallbackPhone.trim()) missing.push('phone')
  return missing
}

/** Only an address with the required parts is sent; a half-typed one is dropped. */
export function addressPayload(a: DraftAddressForm, fallbackPhone = '') {
  if (missingAddressParts(a, fallbackPhone).length > 0) return null
  const phone = a.phone.trim() || fallbackPhone.trim()
  return {
    name: a.name,
    line1: a.line1,
    ...(a.line2 ? { line2: a.line2 } : {}),
    city: a.city,
    stateCode: a.stateCode.trim(),
    pincode: a.pincode.trim(),
    phone,
    countryCode: a.countryCode || HOME_COUNTRY,
  }
}

/**
 * The address switched to another country: India and abroad keep different state and postal
 * fields, so those start blank; the street, city, name and phone stay.
 */
export function withCountry(a: DraftAddressForm, countryCode: string): DraftAddressForm {
  if (countryCode === a.countryCode) return a
  return { ...a, countryCode, stateCode: '', pincode: '' }
}
