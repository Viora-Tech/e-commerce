import { sql } from 'drizzle-orm'
import type { Db } from './client'

export type StoreTx = Parameters<Parameters<Db['transaction']>[0]>[0]

/**
 * Run `fn` inside a transaction scoped to one store. RLS policies read
 * `app.store_id`, so every query in `fn` sees only that store's rows. `catalogId` also sets
 * `app.catalog_id` (the storefront's market sells from that catalog only: Markets › Catalogs),
 * and `actorName` sets `app.actor_name` (who is acting, for rows that record it by column
 * default: stock history). All of them go in one statement: every admin call opens one of these
 * transactions, so a second `set_config` round trip cost each page dozens.
 */
export async function withStore<T>(
  db: Db,
  storeId: string,
  fn: (tx: StoreTx) => Promise<T>,
  options: { catalogId?: string | null | undefined; actorName?: string | undefined } = {},
): Promise<T> {
  // Writes made beside this transaction (`commitBeside`), one after the other.
  let beside: Promise<unknown> | null = null
  try {
    return await db.transaction(async (tx) => {
      const settings = [sql`set_config('app.store_id', ${storeId}, true)`]
      if (options.catalogId)
        settings.push(sql`set_config('app.catalog_id', ${options.catalogId}, true)`)
      if (options.actorName !== undefined) {
        settings.push(sql`set_config('app.actor_name', ${options.actorName}, true)`)
      }
      await tx.execute(sql`select ${sql.join(settings, sql`, `)}`)
      writersBeside.set(tx, (write) => {
        const run = () => withStore(db, storeId, write, options)
        const mine = beside ? beside.then(run, run) : run()
        beside = mine.catch(() => {})
        return mine
      })
      return fn(tx)
    })
  } finally {
    // One still waiting (no free connection, a row this transaction held) lands before we leave.
    if (beside) await beside
  }
}

type WriteBeside = (tx: StoreTx) => Promise<void>

/** How each open `withStore` transaction writes something on its own connection. */
const writersBeside = new WeakMap<object, (write: WriteBeside) => Promise<void>>()

/** How long the caller waits for a write beside it; after that it lands when the caller ends. */
const BESIDE_WAIT_MS = 3_000

/**
 * Save something that must stay even when `tx` rolls back: what an outside service already did
 * (a courier saved an order), which no rollback can undo. `write` runs in a transaction of its
 * own, committed before this returns, so whoever waits on a lock `tx` holds sees it at once.
 * It must not touch rows `tx` has locked, nor point a foreign key at them. When it cannot run
 * within three seconds the caller goes on, and it lands as soon as `tx` ends either way. A `tx`
 * that `withStore` did not open runs `write` itself.
 */
export async function commitBeside(tx: StoreTx, write: WriteBeside): Promise<void> {
  const writer = writersBeside.get(tx)
  if (!writer) return write(tx)
  let timer: ReturnType<typeof setTimeout> | undefined
  const waited = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, BESIDE_WAIT_MS)
  })
  try {
    await Promise.race([writer(write), waited])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Deliberately unscoped transaction. Only meaningful on an owner connection
 * (migrations, cross-store admin jobs). On the app connection it sees nothing.
 * Named so it stands out in review.
 */
export async function withoutStore<T>(db: Db, fn: (tx: StoreTx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => fn(tx))
}
