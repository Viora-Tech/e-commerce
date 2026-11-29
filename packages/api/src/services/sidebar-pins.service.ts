import { type StoreTx, storeMember } from '@commerce/db'
import { and, eq } from 'drizzle-orm'

/** How many rows one member may pin, and the longest row key (a sidebar path). */
export const SIDEBAR_PINS_MAX = 100
export const SIDEBAR_PIN_KEY_MAX = 200

/**
 * The saved pins as a clean list (unique keys, capped), or null when the member never pinned
 * anything, so the admin shows its default rows.
 */
export function parseSidebarPins(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const keys = value.filter(
    (k): k is string => typeof k === 'string' && k.length > 0 && k.length <= SIDEBAR_PIN_KEY_MAX,
  )
  return [...new Set(keys)].slice(0, SIDEBAR_PINS_MAX)
}

/** The app and sales channel rows this member pinned in the sidebar; null when never set. */
export async function loadSidebarPins(
  tx: StoreTx,
  storeId: string,
  userId: string,
): Promise<string[] | null> {
  const [row] = await tx
    .select({ pins: storeMember.sidebarPins })
    .from(storeMember)
    .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, userId)))
  return parseSidebarPins(row?.pins)
}

/** Saves this member's pins on their own staff row only, and returns what was kept. */
export async function saveSidebarPins(
  tx: StoreTx,
  storeId: string,
  userId: string,
  pins: readonly string[],
): Promise<string[]> {
  const parsed = parseSidebarPins(pins) ?? []
  await tx
    .update(storeMember)
    .set({ sidebarPins: parsed, updatedAt: new Date() })
    .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, userId)))
  return parsed
}
