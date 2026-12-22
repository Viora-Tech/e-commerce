/**
 * SOURCE OF TRUTH KEYWORDS: buildVelocityEligibility, readVelocityEligibility, check-eligibility
 * WHAT:  Our availability question turned into Velocity's Check Eligibility body (`amount` in
 *        rupees and the shopper with their address), and a reader for its answer
 *        (`data.isEligible`, or `data.status` "eligible" / "ineligible").
 * WHY:   Pure, so the mapping and the answer shapes are tested without a network. The reader
 *        answers null for a shape it does not know, and the caller then shows Velocity.
 * WHERE: VelocityProvider.checkAvailability (velocity.ts).
 */
import type { AvailabilityInput } from '@commerce/payments'
import { paiseToRupees, velocityCustomer, velocityMobile } from './order'

/** Null without a 10-digit Indian mobile: Velocity cannot be offered then at all. */
export function buildVelocityEligibility(input: AvailabilityInput): Record<string, unknown> | null {
  const phone = velocityMobile(input.customer.phone)
  if (!phone) return null
  return {
    amount: paiseToRupees(input.amountPaise),
    customer: velocityCustomer({
      name: input.customer.name,
      email: input.customer.email,
      phone,
      address: input.shipping,
    }),
  }
}

export function readVelocityEligibility(answer: unknown): boolean | null {
  if (!answer || typeof answer !== 'object') return null
  const data = (answer as { data?: unknown }).data
  if (!data || typeof data !== 'object') return null
  const d = data as { isEligible?: unknown; status?: unknown }
  if (typeof d.isEligible === 'boolean') return d.isEligible
  const s = typeof d.status === 'string' ? d.status.trim().toLowerCase() : ''
  if (s === 'eligible') return true
  if (s === 'ineligible') return false
  return null
}
