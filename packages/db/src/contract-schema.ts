import { sql } from 'drizzle-orm'
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { catalog } from './market-schema'
import { company, customer, newId, order, store } from './schema'

const CONTRACT_STATUSES = ['draft', 'sent', 'viewed', 'signed'] as const
const CONTRACT_EVENT_KINDS = [
  'sent',
  'resent',
  'cancelled',
  'viewed',
  'change_asked',
  'signed',
] as const

/**
 * A contract with a company (0313). Written by `@commerce/core` contracts/ only. `snapshot` is the
 * copy the company reads, frozen when it is sent; a signed row is final (database trigger).
 */
export const companyContract = pgTable(
  'company_contract',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => company.id),
    name: text('name').notNull(),
    templateKey: text('template_key'),
    /** The merchant's wording, with its {company}-style blanks still in it. */
    body: text('body').notNull(),
    status: text('status', { enum: CONTRACT_STATUSES }).notNull().default('draft'),
    /** The price list: a catalog. */
    catalogId: uuid('catalog_id').references(() => catalog.id, { onDelete: 'set null' }),
    paymentTerms: text('payment_terms').notNull(),
    startsOn: date('starts_on', { mode: 'string' }).notNull(),
    endsOn: date('ends_on', { mode: 'string' }),
    draftOrderId: uuid('draft_order_id').references(() => order.id, { onDelete: 'set null' }),
    /** The contact who signs. */
    signerCustomerId: uuid('signer_customer_id').references(() => customer.id, {
      onDelete: 'set null',
    }),
    linkDays: integer('link_days').notNull().default(14),
    /** SHA-256 of the link's token; the token itself is never stored. */
    tokenHash: text('token_hash'),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    snapshot: jsonb('snapshot').$type<unknown>(),
    snapshotSha256: text('snapshot_sha256'),
    sentToName: text('sent_to_name'),
    sentToEmail: text('sent_to_email'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    viewedAt: timestamp('viewed_at', { withTimezone: true }),
    signedAt: timestamp('signed_at', { withTimezone: true }),
    signedName: text('signed_name'),
    /** The drawn signature as points, never markup. */
    signature: jsonb('signature').$type<unknown>(),
    signedIp: text('signed_ip'),
    signedUserAgent: text('signed_user_agent'),
    /** The staff member who wrote it. */
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('company_contract_token').on(t.tokenHash),
    index('company_contract_company').on(t.storeId, t.companyId, t.updatedAt),
    index('company_contract_draft_order').on(t.draftOrderId),
    index('company_contract_signer_contact').on(t.signerCustomerId),
    check(
      'company_contract_status_check',
      sql`${t.status} in ('draft', 'sent', 'viewed', 'signed')`,
    ),
    check('company_contract_link_days_check', sql`${t.linkDays} between 1 and 90`),
    check(
      'company_contract_frozen_check',
      sql`${t.status} = 'draft' or (${t.snapshot} is not null and ${t.snapshotSha256} is not null and ${t.sentAt} is not null)`,
    ),
    check(
      'company_contract_signed_check',
      sql`${t.status} <> 'signed' or (${t.signedAt} is not null and ${t.signedName} is not null and ${t.signature} is not null)`,
    ),
  ],
)

/** What happened to a contract, and what the company asked to change. */
export const companyContractEvent = pgTable(
  'company_contract_event',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => companyContract.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CONTRACT_EVENT_KINDS }).notNull(),
    /** The company's own words when it asks for a change. */
    message: text('message'),
    /** The staff member; null when the company did it. */
    actor: text('actor'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('company_contract_event_contract').on(t.contractId, t.createdAt),
    check(
      'company_contract_event_kind_check',
      sql`${t.kind} in ('sent', 'resent', 'cancelled', 'viewed', 'change_asked', 'signed')`,
    ),
  ],
)

/** Which contacts sign a company's contracts. Counts only while the contact is still in it. */
export const companyContractSigner = pgTable(
  'company_contract_signer',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    companyId: uuid('company_id')
      .notNull()
      .references(() => company.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customer.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('company_contract_signer_customer').on(t.customerId),
    index('company_contract_signer_company').on(t.companyId),
  ],
)
