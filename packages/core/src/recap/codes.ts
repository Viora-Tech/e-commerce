/** SOURCE OF TRUTH: Year recap thank-you codes — WHAT: the one-use discount code made for one customer when their recap is sent / WHY: codes go through the store's own discounts engine, tied to that customer, and a retried send finds the code it made the first time */
import { createHash } from 'node:crypto'
import { discount, type StoreTx } from '@commerce/db'
import { and, eq } from 'drizzle-orm'
import type { RecapGift } from './schemas'

/** Letters and digits that cannot be misread (no 0/O, 1/I/L). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

/** `THANKS-7K2QX9FD`: the prefix, then eight characters fixed by the store, customer and year. */
function recapCodeFor(input: {
  storeId: string
  customerId: string
  year: number
  prefix: string
}): string {
  const head =
    input.prefix
      .replace(/[^A-Za-z]/g, '')
      .toUpperCase()
      .slice(0, 12) || 'THANKS'
  const digest = createHash('sha256')
    .update(`recap:${input.storeId}:${input.customerId}:${input.year}`)
    .digest()
  let tail = ''
  for (let i = 0; i < 8; i++) tail += ALPHABET[(digest[i] ?? 0) % ALPHABET.length]
  return `${head}-${tail}`
}

/**
 * The customer's code: one use, only for that customer, until `endsAt`; `fixed` gifts may need a
 * minimum subtotal. Returns the code (the existing one on a retry), or null for `none`.
 */
export async function issueRecapCode(
  tx: StoreTx,
  storeId: string,
  input: {
    customerId: string
    year: number
    prefix: string
    gift: RecapGift
    endsAt: Date
    title: string
    now?: Date
  },
): Promise<string | null> {
  if (input.gift.kind === 'none') return null
  const code = recapCodeFor({ storeId, ...input })
  const [existing] = await tx
    .select({ id: discount.id })
    .from(discount)
    .where(and(eq(discount.storeId, storeId), eq(discount.code, code)))
  if (existing) return code
  const percent = input.gift.kind === 'percent'
  await tx.insert(discount).values({
    storeId,
    title: `${input.title} · ${code}`.slice(0, 120),
    kind: 'code',
    code,
    method: percent ? 'percent' : 'fixed',
    // Percent is stored in hundredths (10% = 1000), a fixed amount in paise.
    value: percent ? Math.min(90, Math.max(1, input.gift.percent)) * 100 : input.gift.amountPaise,
    minSubtotalPaise: input.gift.minSubtotalPaise > 0 ? input.gift.minSubtotalPaise : null,
    usageLimit: 1,
    usagePerCustomer: 1,
    customerEligibility: 'customers',
    eligibleIds: [input.customerId],
    startsAt: input.now ?? new Date(),
    endsAt: input.endsAt,
    status: 'active',
  })
  return code
}
