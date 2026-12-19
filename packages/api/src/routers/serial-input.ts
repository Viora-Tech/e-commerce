/**
 * Serial numbers as inputs: one scan, a list of them, and the serials scanned for each line of an
 * order. Shared by the serials router and every call that packs, books or receives.
 */
import type { PackSerials } from '@commerce/core'
import type { StoreTx } from '@commerce/db'
import { z } from 'zod'
import { BULK_MAX } from '../procedures'

/** Serials one call may carry: a big delivery is sent in parts. */
export const SERIALS_PER_CALL = 1000

/** One scan. Core keeps at most 100 characters and says so in plain words. */
export const serialInput = z.string().max(200)

export const serialListInput = z.array(serialInput).max(SERIALS_PER_CALL)

/** Serial numbers scanned for each order line. Always optional: without them nothing changes. */
export const lineSerialsInput = z
  .array(z.object({ lineId: z.uuid(), serials: serialListInput }))
  .max(BULK_MAX)

type Scans = z.infer<typeof lineSerialsInput>
type Member = { session: { user: { email: string } } }

/** The scans of a pack or a booking, with who made them; undefined when there are none. */
export const packSerials = (context: Member, lines: Scans | undefined): PackSerials | undefined =>
  lines?.length ? { lines, by: context.session.user.email } : undefined

/** The store a serials call works in. */
export const serialsOf = (context: { tx: StoreTx; scope: { storeId: string } }) => ({
  tx: context.tx,
  storeId: context.scope.storeId,
})
