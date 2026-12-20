/** SOURCE OF TRUTH: numberingSql — WHAT: how a product's units got their serial last time: scanned off the box, or a number we made / WHY: Receive items and Missing serials lead with the button that fits, and both read it the same way */
import { type SQL, sql } from 'drizzle-orm'

/** Null until the product has its first serial. */
export type SerialNumbering = 'made' | 'scanned' | null

/** For the variant id in `variantId`: its newest unit decides, else numbers made and not received. */
export const numberingSql = (variantId: SQL) => sql<SerialNumbering>`coalesce(
  (select case when exists (
      select 1 from serial_number n where n.store_id = u.store_id and n.serial_key = u.serial_key
    ) then 'made' else 'scanned' end
    from serial_unit u where u.variant_id = ${variantId} order by u.created_at desc, u.id desc limit 1),
  (select 'made' from serial_batch b where b.variant_id = ${variantId} limit 1))`
