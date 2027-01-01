/**
 * SOURCE OF TRUTH KEYWORDS: snapmintSteps, readDetailsSent, markDetailsSent
 * WHAT:  which of Snapmint's three setup steps are done.
 * WHY:   the steps used to follow the wrong facts: pasting ticked only while a test had just
 *        passed (gone after a reload), and sending ticked only once Snapmint was on at checkout,
 *        which nobody can do before sending. Emailing Snapmint happens outside the admin, so the
 *        merchant says so; pasted details count as soon as they are saved.
 * WHERE: the Snapmint app's Connect page.
 */
import type { FieldValues } from '@/components/apps/shared/provider-settings'
import { type StorageScope, scopedStorageKey } from '@/lib/storage-scope'

const filled = (v: string | undefined) => (v ?? '').trim().length > 0

export const keysFilled = (values: FieldValues) =>
  filled(values.merchantId) && filled(values.merchantKey) && filled(values.merchantToken)

type StepFacts = {
  values: FieldValues
  savedValues: FieldValues
  /** Snapmint is on at checkout. */
  enabled: boolean
  /** "Test connection" passed on this visit. */
  testPassed: boolean
  /** The merchant opened Snapmint's site from step one. */
  opened: boolean
  /** The merchant said both things were sent. */
  sent: boolean
}

export function snapmintSteps({
  values,
  savedValues,
  enabled,
  testPassed,
  opened,
  sent,
}: StepFacts) {
  return {
    one: opened || filled(values.merchantId),
    two: sent || (enabled && filled(savedValues.merchantId)),
    three: keysFilled(savedValues) || (keysFilled(values) && testPassed),
  }
}

/** One mark per store and app, in this browser: it only moves the guide on. Velocity's Connect
 *  page uses the same mark under its own app id. */
const sentKey = (scope: StorageScope | null, app: string) =>
  scopedStorageKey(`${app}-details-sent`, scope, { perUser: false })

export function readDetailsSent(scope: StorageScope | null, app = 'snapmint'): boolean {
  const key = sentKey(scope, app)
  if (!key) return false
  try {
    return localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

export function markDetailsSent(scope: StorageScope | null, app = 'snapmint'): void {
  const key = sentKey(scope, app)
  if (!key) return
  try {
    localStorage.setItem(key, 'true')
  } catch {
    // Blocked storage: the step stays ticked for this visit only.
  }
}
