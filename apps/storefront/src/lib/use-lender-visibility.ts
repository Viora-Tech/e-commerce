import { normaliseMobile } from '@commerce/core/account-patterns'
import { isAbroad } from '@commerce/core/checkout-address'
import { isLenderProvider } from '@commerce/core/emi'
import { useEffect, useRef, useState } from 'react'
import type { CheckoutFormState } from './checkout-form-state'
import { fullNameOf } from './checkout-form-state'
import { lenderBlockFor, withLenderBlock } from './lender-block'
import { lenderVisibleAction } from './lender-visibility-actions'
import type { CheckoutMethod } from './payments'

/** Ask once the shopper stops typing for this long. */
const ASK_AFTER_MS = 700

/**
 * The checkout's ways to pay, with each lender (Snapmint, Velocity) that cannot take this order
 * marked `blocked`: its eligibility check says no to the shopper, or the amount is outside its
 * limits. It stays on the list and says why (owner, 19 Dec 2026). It is left out only without a
 * 10-digit Indian mobile on an Indian address. While the check runs, or when it fails, it can be
 * picked; the lender still decides on its own page. Each answer is remembered per lender and
 * shopper details, so moving between steps asks nothing again.
 */
export function useLenderVisibility(
  methods: CheckoutMethod[],
  form: CheckoutFormState,
  subtotalPaise: number,
  discountPaise = 0,
): CheckoutMethod[] {
  const orderValuePaise = Math.max(0, subtotalPaise - discountPaise)
  const lenders = methods.filter((m) => isLenderProvider(m.id)).map((m) => m.id)
  const phone = normaliseMobile(form.phone)
  const eligible = !!phone && !isAbroad(form.countryCode)
  // Snapmint's check rounds above ₹10,000 down to 10,000: steps of ₹100 are close enough.
  const roughValue = Math.round(orderValuePaise / 10_000) * 10_000
  const shopper = [
    phone,
    roughValue,
    fullNameOf(form),
    form.email,
    form.line1,
    form.line2,
    form.city,
    form.stateCode,
    form.pincode,
  ].join('|')
  const keyOf = (id: string) => `${id}|${shopper}`
  const keys = lenders.map(keyOf).join('\n')
  const answers = useRef(new Map<string, boolean>())
  const [, setAnswered] = useState(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `keys` covers every field the check reads.
  useEffect(() => {
    const open = lenders.filter((id) => !answers.current.has(keyOf(id)))
    if (!eligible || open.length === 0) return
    let live = true
    const timer = setTimeout(() => {
      for (const id of open) {
        const key = keyOf(id)
        lenderVisibleAction({
          providerId: id,
          amountPaise: roughValue,
          name: fullNameOf(form),
          email: form.email,
          phone: phone ?? '',
          line1: form.line1,
          line2: form.line2,
          city: form.city,
          stateCode: form.stateCode,
          pincode: form.pincode,
        })
          .catch(() => true)
          .then((visible) => {
            answers.current.set(key, visible)
            if (live) setAnswered((n) => n + 1)
          })
      }
    }, ASK_AFTER_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [keys, eligible])

  if (lenders.length === 0) return methods
  if (!eligible) return methods.filter((m) => !isLenderProvider(m.id))
  return lenders.reduce(
    (shown, id) =>
      withLenderBlock(
        shown,
        id,
        lenderBlockFor(
          orderValuePaise,
          answers.current.get(keyOf(id)),
          id,
          methods.find((m) => m.id === id)?.limits,
        ),
      ),
    methods,
  )
}
