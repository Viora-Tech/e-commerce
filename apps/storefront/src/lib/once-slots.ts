import type { ReactElement } from 'react'

/**
 * Hand-off of a page's fixed markup from the server components to the server render of the
 * HTML, so it is sent once (`lib/send-once.tsx`). The same idea as `lib/liquid-slots.ts`, for our
 * own blocks: React elements instead of a theme's HTML.
 *
 * Slots are named by a digest of what they hold, so every request drawing the same section
 * shares one slot, a slot can be read more than once, and what a slot shows is always what its
 * name says. One not parked again within `SLOT_TTL_MS` is dropped.
 *
 * The store lives on `globalThis` because the server components and the HTML render load their
 * own copies of this module.
 */

type Slot = { element: ReactElement; at: number }
type Store = { slots: Map<string, Slot>; swept: number }

const SLOT_TTL_MS = 60_000
const KEY = Symbol.for('commerce.onceSlots')

const holder = globalThis as { [KEY]?: Store }

function sweep(s: Store, now: number) {
  if (now - s.swept < SLOT_TTL_MS / 4) return
  s.swept = now
  // Parking a slot again moves it to the end, so the oldest come first.
  for (const [digest, slot] of s.slots) {
    if (now - slot.at < SLOT_TTL_MS) break
    s.slots.delete(digest)
  }
}

/** Parks `element` for the HTML render under the digest of its content. Server only. */
export function putOnceSlot(digest: string, element: ReactElement, now = Date.now()) {
  const s = holder[KEY] ?? { slots: new Map(), swept: now }
  holder[KEY] = s
  sweep(s, now)
  s.slots.delete(digest)
  s.slots.set(digest, { element, at: now })
}

/** The element parked under `digest`. Undefined in the browser. */
export function readOnceSlot(digest: string): ReactElement | undefined {
  return holder[KEY]?.slots.get(digest)?.element
}
