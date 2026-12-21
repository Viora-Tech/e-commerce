/** SOURCE OF TRUTH: oncePerRequest, stock_request
 * WHAT:  Runs a stock change once per request id: the first call runs and its answer is kept; the
 *        same id again gets that answer with `replayed: true`, and nothing changes.
 * WHY:   A phone in a warehouse loses answers. "Add 5" sent twice must not add 10. The answer is
 *        written in the transaction of the change, so a refused or failed call leaves no trace and
 *        can be sent again.
 * WHERE: inventory/scanned-code.ts, serials/add-with-stock.ts.
 */
import { createHash } from 'node:crypto'
import { stockRequest } from '@commerce/db'
import { and, eq, sql } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { InventoryError } from './levels-error'

type StockRequest = {
  requestId: string
  kind: 'save_scanned_code' | 'add_serials_with_stock'
  /** Everything that was asked, its keys always written in the same order. */
  input: object
}

/** `run` must do all its work in `ctx.tx`, and its answer must be plain JSON (no dates). */
export async function oncePerRequest<T extends object>(
  ctx: StoreContext,
  { requestId, kind, input }: StockRequest,
  run: () => Promise<T>,
): Promise<T & { replayed: boolean }> {
  // The same request twice at once: the second waits here, then finds the first one's answer.
  await ctx.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`stock_request:${ctx.storeId}:${requestId}`}, 0))`,
  )
  const inputHash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  const [before] = await ctx.tx
    .select()
    .from(stockRequest)
    .where(and(eq(stockRequest.storeId, ctx.storeId), eq(stockRequest.requestId, requestId)))
  if (before) {
    if (before.kind !== kind || before.inputHash !== inputHash) {
      throw new InventoryError(
        'REQUEST_ID_USED',
        'This was already saved with other details. Scan the code again.',
        { storeId: ctx.storeId },
      )
    }
    return { ...(before.answer as T), replayed: true }
  }
  const answer = await run()
  await ctx.tx
    .insert(stockRequest)
    .values({ storeId: ctx.storeId, requestId, kind, inputHash, answer })
  return { ...answer, replayed: false }
}
