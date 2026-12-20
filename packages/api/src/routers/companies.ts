/** Customers > Companies: businesses that buy from the store and the customers who buy for them. */
import {
  addCompanyContact,
  createCompany,
  deleteCompany,
  GSTIN_MESSAGES,
  getCompany,
  listCompanies,
  permissions,
  removeCompanyContact,
  updateCompany,
  validateGstin,
} from '@commerce/core'
import type { CustomerAddress } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { z } from 'zod'
import { can, SEARCH_MAX } from '../procedures'
import { contractRefusal } from './company-contracts'

/** The address shape a customer's default address uses (`CustomerAddress`). */
const AddressSchema = z.object({
  name: z.string().trim().max(120),
  line1: z.string().trim().max(200),
  line2: z.string().trim().max(200).nullish(),
  city: z.string().trim().max(80),
  stateCode: z.string().trim().max(2),
  pincode: z.string().trim().max(10),
  country: z.string().trim().max(2).optional(),
  phone: z.string().trim().max(30).nullish(),
})

const CompanySchema = z.object({
  name: z.string().trim().min(1).max(160),
  gstin: z.string().trim().max(20).nullish(),
  note: z.string().trim().max(5000).nullish(),
  billingAddress: AddressSchema.nullish(),
  shippingAddress: AddressSchema.nullish(),
})

/**
 * A GSTIN typed by staff, checked like the customer page's (`validateGstin`) and stored upper
 * case; blank clears it, undefined leaves it alone.
 */
function parseGstin(raw: string | null | undefined): string | null | undefined {
  if (raw === undefined) return undefined
  if (raw === null || raw.trim() === '') return null
  const check = validateGstin(raw)
  if (check.ok) return check.gstin
  throw new ORPCError('BAD_REQUEST', {
    message: GSTIN_MESSAGES[check.reason as keyof typeof GSTIN_MESSAGES] ?? GSTIN_MESSAGES.shape,
    data: { field: 'gstin' },
  })
}

function notFound(): never {
  throw new ORPCError('NOT_FOUND', { message: 'Company not found' })
}

type AddressInput = z.infer<typeof AddressSchema> | null | undefined

/** The typed address as stored (`CustomerAddress`); null clears it, undefined leaves it. */
function toAddress(a: AddressInput): CustomerAddress | null | undefined {
  if (!a) return a
  return {
    name: a.name,
    line1: a.line1,
    line2: a.line2 || null,
    city: a.city,
    stateCode: a.stateCode,
    pincode: a.pincode,
    country: a.country || 'IN',
    phone: a.phone || null,
  }
}

/** The fields of a create or update, with the GSTIN checked and addresses normalised. */
type CompanyFields = z.infer<typeof CompanySchema>

function fieldsOf(input: { [K in keyof CompanyFields]?: CompanyFields[K] | undefined }) {
  return {
    name: input.name,
    gstin: parseGstin(input.gstin),
    note: input.note === undefined ? undefined : input.note || null,
    billingAddress: toAddress(input.billingAddress),
    shippingAddress: toAddress(input.shippingAddress),
  }
}

export const companiesRouter = {
  /** The store's companies with their contacts, orders and amount spent, searchable by name or GSTIN. */
  list: can(permissions.CUSTOMERS_READ)
    .input(z.object({ search: z.string().trim().max(SEARCH_MAX).optional() }).optional())
    .handler(({ context, input }) => listCompanies(context.tx, { search: input?.search })),

  /** One company with its contacts, latest orders and totals; null when it is not this store's. */
  get: can(permissions.CUSTOMERS_READ)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) => getCompany(context.tx, input.id)),

  /** Adds a company (name, GSTIN, billing and shipping address, note). */
  create: can(permissions.CUSTOMERS_WRITE)
    .input(CompanySchema)
    .handler(({ context, input }) =>
      createCompany(context.tx, context.scope.storeId, { ...fieldsOf(input), name: input.name }),
    ),

  /** Changes a company's details; a field left out stays as it is. */
  update: can(permissions.CUSTOMERS_WRITE)
    .input(CompanySchema.partial().extend({ id: z.uuid() }))
    .handler(async ({ context, input: { id, ...patch } }) => {
      const row = await updateCompany(context.tx, id, fieldsOf(patch))
      return row ?? notFound()
    }),

  /** Deletes a company; its contacts stay as customers, only unlinked. One with a signed contract is refused. */
  delete: can(permissions.CUSTOMERS_DELETE)
    .input(z.object({ id: z.uuid() }))
    .handler(({ context, input }) =>
      contractRefusal(() => deleteCompany(context.tx, context.scope.storeId, input.id)),
    ),

  /** Links an existing customer to the company as a contact (moving them from any other company). */
  addContact: can(permissions.CUSTOMERS_WRITE)
    .input(z.object({ companyId: z.uuid(), customerId: z.uuid() }))
    .handler(async ({ context, input }) => {
      const row = await addCompanyContact(context.tx, input.companyId, input.customerId)
      if (!row) throw new ORPCError('NOT_FOUND', { message: 'Company or customer not found' })
      return row
    }),

  /** Unlinks a customer from the company; the customer stays. */
  removeContact: can(permissions.CUSTOMERS_WRITE)
    .input(z.object({ companyId: z.uuid(), customerId: z.uuid() }))
    .handler(({ context, input }) =>
      removeCompanyContact(context.tx, input.companyId, input.customerId),
    ),
}
