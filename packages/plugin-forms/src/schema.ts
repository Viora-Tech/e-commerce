import { newId, store } from '@commerce/db'
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import type {
  CustomFormField,
  CustomFormSettings,
  FormAnswer,
  SubmissionFile,
} from './custom-form-types'

/**
 * Tables owned by the Forms app. They live in the platform's single migration chain
 * (packages/db/drizzle) and carry `store_id`, so `apply_store_rls()` isolates them like
 * core tables.
 */

/**
 * One message a shopper sent from a theme's contact or advice form. `fields` holds every
 * other `contact[...]` field of the form (an advice form's "skin type") as JSON text.
 */
export const contactMessage = pgTable(
  'contact_message',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    name: text('name').notNull().default(''),
    email: text('email').notNull().default(''),
    phone: text('phone').notNull().default(''),
    body: text('body').notNull().default(''),
    fields: text('fields').notNull().default('{}'),
    /** The storefront path the form was on, e.g. `/pages/contact`. */
    path: text('path').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('contact_message_store_created').on(t.storeId, t.createdAt)],
)

/**
 * A form the merchant builds in the app (a manufacturer's details for a WPC approval) and shares
 * as `/forms/<slug>` on the shop. `fields` and `settings` are checked by `cleanFields` and
 * `cleanSettings` before every write. Only an `active` form is shown and takes posts.
 */
export const customForm = pgTable(
  'custom_form',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    description: text('description').notNull().default(''),
    fields: jsonb('fields').$type<CustomFormField[]>().notNull().default([]),
    settings: jsonb('settings').$type<CustomFormSettings>().notNull(),
    status: text('status', { enum: ['draft', 'active', 'closed'] })
      .notNull()
      .default('draft'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('custom_form_store_slug').on(t.storeId, t.slug),
    check('custom_form_status', sql`${t.status} in ('draft','active','closed')`),
  ],
)

/**
 * One filled form. `data` is field key to the text given (an object for an agreement or a
 * signature, see `FormAnswer`); `files` the uploads, kept privately
 * under `stores/<storeId>/private/forms/` and only ever downloaded by staff through the admin.
 */
export const customFormSubmission = pgTable(
  'custom_form_submission',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    storeId: uuid('store_id')
      .notNull()
      .references(() => store.id),
    formId: uuid('form_id')
      .notNull()
      .references(() => customForm.id, { onDelete: 'cascade' }),
    data: jsonb('data').$type<Record<string, FormAnswer>>().notNull().default({}),
    files: jsonb('files').$type<SubmissionFile[]>().notNull().default([]),
    submitterName: text('submitter_name').notNull().default(''),
    submitterEmail: text('submitter_email').notNull().default(''),
    ip: text('ip').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('custom_form_submission_form_created').on(t.storeId, t.formId, t.createdAt)],
)
