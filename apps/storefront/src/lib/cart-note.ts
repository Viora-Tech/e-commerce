/**
 * The Cart drawer's note key (`CART_NOTE_KEY` in the blocks' `cart-drawer-notes.tsx`), repeated here
 * so checkout does not load the drawer's code for one string.
 */
const CART_NOTE_KEY = 'cu-order-note'

/** Longest note the checkout's order note takes from the cart drawer. */
const MAX_NOTE = 500

/**
 * The note a shopper typed in the Cart drawer's Additional notes (kept in this browser), or ''
 * when there is none or storage is blocked. Checkout starts its order note with it.
 */
export function readCartNote(): string {
  try {
    return (window.localStorage.getItem(CART_NOTE_KEY) ?? '').trim().slice(0, MAX_NOTE)
  } catch {
    return ''
  }
}

/** Keeps the cart's note in this browser until checkout; an empty one clears it. */
export function writeCartNote(note: string): void {
  try {
    if (note.trim()) window.localStorage.setItem(CART_NOTE_KEY, note)
    else window.localStorage.removeItem(CART_NOTE_KEY)
  } catch {
    // Storage blocked: the note stays on screen only.
  }
}
