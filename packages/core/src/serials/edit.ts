/** SOURCE OF TRUTH: correctSerial, writeOffSerials — WHAT: fixing a serial that was typed wrong, and removing units that are lost or damaged / WHY: both keep the unit's life: the old serial and the reason stay on its events. Neither changes a stock count */
import { isUniqueViolation, serialUnit } from '@commerce/db'
import { and, eq, inArray } from 'drizzle-orm'
import type { StoreContext } from '../context'
import { cleanSerial, SERIAL_LENGTH_MAX, serialKey } from './rules'
import { addEvents, notInStockMessage, SerialError, unitById } from './units'

/** "Correct serial": the same unit, whatever its state, under the serial it really has. */
export async function correctSerial(
  ctx: StoreContext,
  input: { id: string; serial: string },
  author: string | null,
): Promise<{ id: string; serial: string }> {
  const refuse = (code: 'SERIAL_EMPTY' | 'SERIAL_TAKEN', message: string) =>
    new SerialError(code, message, { storeId: ctx.storeId, serial })
  const serial = cleanSerial(input.serial)
  const key = serialKey(input.serial)
  if (!key) throw refuse('SERIAL_EMPTY', 'Type the serial number.')
  if (serial.length > SERIAL_LENGTH_MAX) {
    throw refuse('SERIAL_EMPTY', `A serial can be ${SERIAL_LENGTH_MAX} characters.`)
  }
  const unit = await unitById(ctx, input.id)
  if (unit.serial === serial) return { id: unit.id, serial }
  const taken = refuse('SERIAL_TAKEN', `Serial ${serial} is already used by another unit.`)
  const [other] = await ctx.tx
    .select({ id: serialUnit.id })
    .from(serialUnit)
    .where(and(eq(serialUnit.variantId, unit.variantId), eq(serialUnit.serialKey, key)))
  if (other && other.id !== unit.id) throw taken
  try {
    await ctx.tx
      .update(serialUnit)
      .set({ serial, serialKey: key, updatedAt: new Date() })
      .where(eq(serialUnit.id, unit.id))
  } catch (err) {
    if (isUniqueViolation(err)) throw taken
    throw err
  }
  await addEvents(ctx, [{ serialUnitId: unit.id, kind: 'corrected', note: unit.serial, author }])
  return { id: unit.id, serial }
}

/** Removes units that are lost or damaged. One a customer has, or had replaced, is refused alone. */
export async function writeOffSerials(
  ctx: StoreContext,
  input: { ids: readonly string[]; reason?: string | null | undefined },
  author: string | null,
): Promise<{ writtenOff: number; refused: { id: string; serial: string; message: string }[] }> {
  const units = await ctx.tx
    .select()
    .from(serialUnit)
    .where(and(eq(serialUnit.storeId, ctx.storeId), inArray(serialUnit.id, [...input.ids])))
    .orderBy(serialUnit.id)
    .for('update')
  if (units.length === 0) {
    throw new SerialError('SERIAL_NOT_FOUND', 'Serial number not found.', { storeId: ctx.storeId })
  }
  const refused: { id: string; serial: string; message: string }[] = []
  const gone: string[] = []
  for (const u of units) {
    if (u.status === 'in_stock' || u.status === 'returned') gone.push(u.id)
    else refused.push({ id: u.id, serial: u.serial, message: await notInStockMessage(ctx, u) })
  }
  if (gone.length > 0) {
    await ctx.tx
      .update(serialUnit)
      .set({ status: 'written_off', updatedAt: new Date() })
      .where(inArray(serialUnit.id, gone))
    const note = input.reason?.trim() || null
    await addEvents(
      ctx,
      gone.map((id) => ({ serialUnitId: id, kind: 'written_off' as const, note, author })),
    )
  }
  return { writtenOff: gone.length, refused }
}
