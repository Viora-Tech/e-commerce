/** An address on a draft. India: the state's two letters and a 6-digit PIN. */
export type DraftAddress = {
  name: string
  line1: string
  line2: string
  city: string
  stateCode: string
  pincode: string
  phone: string
  countryCode: string
}

export const HOME = 'IN'

export const NO_ADDRESS: DraftAddress = {
  name: '',
  line1: '',
  line2: '',
  city: '',
  stateCode: '',
  pincode: '',
  phone: '',
  countryCode: HOME,
}

type SavedAddress = {
  name: string
  line1: string
  line2?: string | null
  city: string
  stateCode: string
  pincode: string
  phone?: string | null
  country?: string | null
}

export type AddressPart = 'name' | 'line1' | 'city' | 'stateCode' | 'pincode' | 'phone'

export const isAbroad = (a: { countryCode: string }) => a.countryCode !== HOME

/** What an Indian address still lacks, in the form's order, by the server's own rule. */
export function missingParts(a: DraftAddress): AddressPart[] {
  const out: AddressPart[] = []
  if (!/^[1-9]\d{5}$/.test(a.pincode)) out.push('pincode')
  if (!a.line1.trim()) out.push('line1')
  if (!a.city.trim()) out.push('city')
  if (!/^[A-Z]{2}$/.test(a.stateCode)) out.push('stateCode')
  if (!a.name.trim()) out.push('name')
  if (a.phone.replace(/\D/g, '').length < 6) out.push('phone')
  return out
}

/** A saved address, with the customer's name and phone where it has none of its own. */
export function addressFrom(
  a: SavedAddress,
  contact: { name: string; phone: string } = { name: '', phone: '' },
): DraftAddress {
  return {
    name: a.name?.trim() || contact.name,
    line1: a.line1 ?? '',
    line2: a.line2 ?? '',
    city: a.city ?? '',
    stateCode: (a.stateCode ?? '').trim().toUpperCase(),
    pincode: (a.pincode ?? '').trim(),
    phone: a.phone?.trim() || contact.phone,
    countryCode: (a.country || HOME).toUpperCase(),
  }
}

/** As the server takes it. */
export const addressInput = ({ line2, ...a }: DraftAddress) => ({
  ...a,
  ...(line2.trim() ? { line2: line2.trim() } : {}),
})
