import { bigint, date, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core'

/*
 * Hand-back log: what the Rust servers (api-rs, storefront-rs) could not answer and handed to
 * Next/TS, counted per day, server, path and reason (`apps/*-rs/src/gaps.rs` write it once a
 * minute). Platform table, no store: read to decide what to port before Next is switched off.
 */
export const rustHandback = pgTable(
  'rust_handback',
  {
    day: date('day').notNull(),
    service: text('service').notNull(),
    path: text('path').notNull(),
    reason: text('reason').notNull(),
    hits: bigint('hits', { mode: 'number' }).default(0).notNull(),
    firstAt: timestamp('first_at', { withTimezone: true }).defaultNow().notNull(),
    lastAt: timestamp('last_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: 'rust_handback_pk', columns: [t.day, t.service, t.path, t.reason] }),
  ],
)
