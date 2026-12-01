/** SOURCE OF TRUTH: draft order addresses — WHAT: the shipping and billing address parts a draft takes, and writing them as order snapshots (a separate billing address with its company and checked GSTIN, or none when billing is the shipping address) / WHY: draft orders bill like checkout: one snapshot table, the GST invoice reads the buyer's GSTIN from the order, and the place of supply stays the shipping state */
import { address } from '@commerce/db'
import { z } from 'zod'
import {
  ABROAD_LIMITS,
  abroadAddressErrors,
  abroadPhone,
  abroadRegion,
  checkoutCountry,
  cleanPostalCode,
  isAbroad,
} from '../checkout/address-abroad'
import type { StoreContext } from '../context'
import { CommerceError } from '../errors'
import { GSTIN_MESSAGES, validateGstin } from '../tax/gstin'

/** The parts of a draft address; `checkDraftAddress` judges them for their country. */
const AddressParts = z.object({
  name: z.string().trim().min(1).max(120),
  line1: z.string().trim().min(1).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(120),
  /** India: the GST state code. Abroad: the region (state, province), its code where listed. */
  stateCode: z.string().trim().max(ABROAD_LIMITS.region),
  /** India: the 6-digit PIN code. Abroad: the postcode, checked loosely for its country. */
  pincode: z.string().trim().max(ABROAD_LIMITS.postalCode),
  phone: z.string().trim().min(6).max(20),
  /** ISO 3166-1 alpha-2; left out (or `IN`) is India, as before international drafts. */
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/)
    .optional(),
})

/** Server messages for an address abroad; the admin form shows its own words first. */
const ABROAD_MESSAGES = {
  postcode: 'Enter the postcode',
  postcodeInvalid: 'Enter a valid postcode for this country',
  region: 'Enter the state or province',
  regionInvalid: 'Pick the state or province from the list',
} as const

/**
 * India keeps its own rule (a 6-digit PIN code and an Indian state code); an address abroad is
 * judged by checkout's rule for its country (`abroadAddressErrors`): the postcode's shape where
 * the country has a known one, and the region where the country needs one.
 */
function checkDraftAddress(a: z.infer<typeof AddressParts>, ctx: z.RefinementCtx) {
  const country = checkoutCountry(a.countryCode)
  if (!isAbroad(country)) {
    if (!/^\d{6}$/.test(a.pincode)) {
      ctx.addIssue({ code: 'custom', path: ['pincode'], message: 'Enter a valid 6-digit PIN code' })
    }
    if (!/^[A-Z]{2,3}$/i.test(a.stateCode)) {
      ctx.addIssue({ code: 'custom', path: ['stateCode'], message: 'Pick the state' })
    }
    return
  }
  const errors = abroadAddressErrors(
    { countryCode: country, stateCode: a.stateCode, pincode: a.pincode },
    ABROAD_MESSAGES,
  )
  for (const [key, message] of Object.entries(errors)) {
    ctx.addIssue({ code: 'custom', path: [key], message })
  }
}

export const DraftAddressSchema = AddressParts.superRefine(checkDraftAddress)

/**
 * Where the bill goes when it is not the shipping address: the same parts, plus the company
 * and its GSTIN for a GST invoice (both optional; the GSTIN is checked with `validateGstin`).
 */
export const DraftBillingSchema = AddressParts.extend({
  businessName: z.string().trim().max(200).nullish(),
  gstin: z.string().trim().max(20).nullish(),
}).superRefine(checkDraftAddress)

export type DraftAddress = z.infer<typeof DraftAddressSchema>

/** The draft address's country (`IN` when it names none). */
export const draftCountry = (a: { countryCode?: string | null | undefined } | null | undefined) =>
  checkoutCountry(a?.countryCode)

/** A GSTIN on a draft's billing address that fails `validateGstin`. The message is shown as is. */
export class DraftInvalidGstin extends CommerceError {
  constructor(message: string, storeId?: string) {
    super('DRAFT_INVALID_GSTIN', message, { storeId })
  }
}

/**
 * The address as an order snapshot, stored the way checkout stores one: in India the state code
 * and PIN code; abroad the country, the region as its code where the country's regions are
 * listed (in `state_code`, which couriers abroad read) with its name in `province`, the postcode
 * cleaned, and the phone in E.164 when it reads as a number there.
 */
export async function writeAddress(
  ctx: StoreContext,
  a: DraftAddress | null | undefined,
): Promise<string | null> {
  if (!a) return null
  const country = draftCountry(a)
  const abroad = isAbroad(country)
  const region = abroad ? abroadRegion(country, a.stateCode) : null
  const [row] = await ctx.tx
    .insert(address)
    .values({
      storeId: ctx.storeId,
      name: a.name,
      line1: a.line1,
      line2: a.line2 ?? null,
      city: a.city,
      stateCode: abroad ? (region?.code ?? '') : a.stateCode,
      pincode: abroad ? cleanPostalCode(a.pincode) : a.pincode,
      country,
      province: region?.name ?? null,
      phone: abroad ? (abroadPhone(a.phone, country) ?? a.phone) : a.phone,
    })
    .returning({ id: address.id })
  return row?.id ?? null
}

type BillingColumns = {
  billingAddressId: string | null
  buyerGstin: string | null
  buyerBusinessName: string | null
}

/**
 * The draft's billing columns from its input: none when billing is the shipping address, a new
 * snapshot (and the GSTIN the GST invoice bills) when a billing address is given, and undefined
 * (keep what the draft has) when the input says neither.
 */
export async function writeBilling(
  ctx: StoreContext,
  input: {
    billingSameAsShipping?: boolean | undefined
    billing?: z.infer<typeof DraftBillingSchema> | null | undefined
  },
): Promise<BillingColumns | undefined> {
  if (input.billingSameAsShipping) {
    return { billingAddressId: null, buyerGstin: null, buyerBusinessName: null }
  }
  if (!input.billing) return undefined
  let gstin: string | null = null
  if (input.billing.gstin) {
    const check = validateGstin(input.billing.gstin)
    if (!check.ok) {
      throw new DraftInvalidGstin(
        GSTIN_MESSAGES[check.reason as keyof typeof GSTIN_MESSAGES] ?? GSTIN_MESSAGES.shape,
        ctx.storeId,
      )
    }
    gstin = check.gstin
  }
  return {
    billingAddressId: await writeAddress(ctx, input.billing),
    buyerGstin: gstin,
    // The company the GST invoice bills (with or without a GSTIN).
    buyerBusinessName: input.billing.businessName || null,
  }
}
