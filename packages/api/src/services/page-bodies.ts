import type { StoreTx } from '@commerce/db'
import { page } from '@commerce/db'

/**
 * Every page's content (Lexical JSON) by id, for the Pages list's Content column (Shopify shows
 * the start of each page's text there); the admin turns it into a one-line excerpt.
 */
export async function pageBodies(tx: StoreTx): Promise<Map<string, unknown>> {
  const rows = await tx.select({ id: page.id, body: page.body }).from(page)
  return new Map(rows.map((r) => [r.id, r.body]))
}
