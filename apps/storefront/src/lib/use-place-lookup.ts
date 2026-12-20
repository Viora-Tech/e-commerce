/** SOURCE OF TRUTH: Enter (or Continue) pressed while the PIN code is being looked up — WHAT: remembers the press and goes on once the city and state have landed; once only, and not when the shopper changed anything else meanwhile / WHY: the city was still empty, so the press was spent on calling it missing a moment before it filled itself in */
import { useEffect, useEffectEvent, useState } from 'react'
import type { CheckoutFormState } from '@/lib/checkout-form-state'

/** What the lookup fills in, and the way to pay a courier's answer can move off cash. */
const FILLED: readonly string[] = ['city', 'stateCode', 'payment']

const sameAnswers = (a: CheckoutFormState, b: CheckoutFormState) =>
  (Object.keys(b) as (keyof CheckoutFormState)[]).every((k) => FILLED.includes(k) || a[k] === b[k])

export function usePlaceLookup(form: CheckoutFormState, onReady: () => void) {
  // Hooks
  /** A PIN code's city and state are on their way. */
  const [finding, setFinding] = useState(false)
  /** The form as it was when the shopper pressed Enter, or null when nothing waits. */
  const [pressed, setPressed] = useState<CheckoutFormState | null>(null)
  const resume = useEffectEvent((then: CheckoutFormState) => {
    setPressed(null)
    if (sameAnswers(then, form)) onReady()
  })
  useEffect(() => {
    if (pressed && !finding) resume(pressed)
  }, [pressed, finding])

  return { finding, setFinding, wait: () => setPressed(form) }
}
