/**
 * SOURCE OF TRUTH KEYWORDS: velocitySteps, velocityKeysFilled
 * WHAT:  which of Velocity's three setup steps are done, the same rules as Snapmint's
 *        (`snapmint/setup-steps.ts`, whose "sent" mark this reuses under the `velocity` id).
 * WHY:   saved details tick step three; the emails to Velocity happen outside the admin, so the
 *        merchant says so.
 * WHERE: the Velocity app's Connect page.
 */
import type { FieldValues } from '@/components/apps/shared/provider-settings'

const filled = (v: string | undefined) => (v ?? '').trim().length > 0

export const velocityKeysFilled = (values: FieldValues) =>
  filled(values.merchantId) &&
  filled(values.apiKey) &&
  filled(values.apiSecret) &&
  filled(values.webhookSecret)

type StepFacts = {
  values: FieldValues
  savedValues: FieldValues
  /** Velocity is on at checkout. */
  enabled: boolean
  /** "Test connection" passed on this visit. */
  testPassed: boolean
  /** The merchant opened Velocity's site from step one. */
  opened: boolean
  /** The merchant said both things were sent. */
  sent: boolean
}

export function velocitySteps({
  values,
  savedValues,
  enabled,
  testPassed,
  opened,
  sent,
}: StepFacts) {
  return {
    one: opened || filled(values.merchantId),
    two: sent || (enabled && filled(savedValues.webhookSecret)),
    three: velocityKeysFilled(savedValues) || (velocityKeysFilled(values) && testPassed),
  }
}
