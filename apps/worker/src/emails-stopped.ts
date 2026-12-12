import {
  checkEmailsStopped,
  EMAILS_STOPPED_WINDOW_MS,
  type EmailsStoppedDeps,
} from '@commerce/core'
import { type Db, storesWithRecentOrders } from '@commerce/db'
import type { ErrorReporter } from '@commerce/observability'
import { logger } from '@commerce/observability/logging'

/** Hourly: the watch looks back 6 hours, so a broken store is seen within the hour. */
export const EMAILS_STOPPED_EVERY_MS = 60 * 60 * 1000

/** A store needs at least this many orders in the window before its silence means anything. */
const MIN_ORDERS = 2

/** What Sentry gets: a named error, so every store's alert groups under one issue. */
export class StoreEmailsStopped extends Error {
  constructor(orders: number) {
    super(`Store sent no customer messages for ${orders} orders in the last 6 hours`)
    this.name = 'StoreEmailsStopped'
  }
}

/**
 * One repeat job finds the stores with two or more real orders in the last 6 hours
 * (`stores_with_recent_orders`, ids only) and checks each under RLS (`checkEmailsStopped`): no
 * customer message attempted for any of them emails the owners through the platform account,
 * lights the admin bell (once per 12 hours per store) and reports to Sentry. One store failing
 * is logged and skipped; the next tick tries again.
 */
export function createEmailsStoppedWatch(
  db: Db,
  deps: Omit<EmailsStoppedDeps, 'now'> & { report: ErrorReporter },
) {
  const run = async (now = new Date()) => {
    const since = new Date(now.getTime() - EMAILS_STOPPED_WINDOW_MS)
    const storeIds = await storesWithRecentOrders(db, since, MIN_ORDERS)
    let alerted = 0
    for (const storeId of storeIds) {
      try {
        const r = await checkEmailsStopped(db, storeId, { ...deps, now })
        if (!r.alerted) continue
        alerted++
        logger.error('store customer emails stopped', { storeId, ...r.facts, emailed: r.emailed })
        deps.report(new StoreEmailsStopped(r.facts.orders), {
          where: 'emails-stopped',
          storeId,
        })
      } catch (err) {
        logger.warn('emails stopped check failed', { storeId, error: err })
      }
    }
    return { stores: storeIds.length, alerted }
  }
  return { run }
}
