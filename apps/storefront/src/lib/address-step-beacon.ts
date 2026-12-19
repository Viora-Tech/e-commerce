/**
 * WHAT:  tells the server which address field the shopper left last, at most once per pause
 *        (800 ms after the last field left), and whether the PIN code lookup filled the city and
 *        state. Field names only; no keystrokes, no values.
 * WHY:   the owner sees where shoppers stop on the address step (Analytics > Checkout drop-off).
 * WHERE: `use-checkout-form.ts` (leaving a field, the PIN lookup landing).
 */
import { noteAddressFieldAction } from './checkout-step-actions'

const WAIT_MS = 800

let timer: ReturnType<typeof setTimeout> | null = null
let pinFilled = false

/** The PIN code lookup filled the city and state on this checkout. */
export function notePinFilled(): void {
  pinFilled = true
}

/** The shopper left this field; only the last one of a quick run is sent. */
export function noteAddressField(field: string): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void noteAddressFieldAction(field, pinFilled).catch(() => undefined)
  }, WAIT_MS)
}
