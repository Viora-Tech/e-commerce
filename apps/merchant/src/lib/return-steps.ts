import type { Permission } from '@commerce/core/permissions'
import { EXCHANGE_SEND_WHEN, feeDue, returnActions } from '@commerce/core/returns'
import type { AftercareDetail, ReturnDetail } from './return-types'

export type ReturnStep = 'approve' | 'decline' | 'arrange' | 'receive' | 'replace' | 'refund'
/** Why the rest of a return is done in the admin. */
export type ComputerReason = 'warranty' | 'offer' | 'fee' | 'settle'

export type StepReturn = Pick<
  ReturnDetail,
  | 'kind'
  | 'status'
  | 'resolution'
  | 'restockedAt'
  | 'preferredResolution'
  | 'offer'
  | 'feePaise'
  | 'feePaidAt'
  | 'refundablePaise'
>
export type StepAftercare = {
  newOrder: Pick<NonNullable<AftercareDetail['newOrder']>, 'id'> | null
  rules: Pick<AftercareDetail['rules'], 'sendWhen'>
  exchange: Pick<NonNullable<AftercareDetail['exchange']>, 'soldOut'> | null
}

/** Payments with no gateway to send money back through: cash on delivery, by hand, imported. */
const NO_GATEWAY = new Set(['cod', 'manual', 'shopify'])

/** May an exchange's new item go out now? The same rule as the admin; the server checks it too. */
function maySendNew(r: StepReturn, more: StepAftercare): boolean {
  if (more.newOrder || feeDue(r) || r.preferredResolution !== 'exchange') return false
  if (more.exchange?.soldOut) return false
  // Its order was cancelled since: another one can follow.
  if (r.status === 'resolved') return r.resolution === 'exchange'
  const reached: Record<string, number | undefined> = { received: 0, in_transit: 1, approved: 2 }
  const at = reached[r.status]
  return at !== undefined && at <= EXCHANGE_SEND_WHEN.indexOf(more.rules.sendWhen)
}

/**
 * What can be done from the phone now, the main step first, and why the rest needs the computer.
 * Built on the admin's own `returnActions`, less what the member's role or the server refuses.
 * `more` is null for an ordinary return or RTO; an exchange or claim waits until it is read.
 */
export function returnSteps(
  r: StepReturn,
  more: StepAftercare | null,
  can: (permission: Permission) => boolean,
): { steps: ReturnStep[]; computer: ComputerReason | null } {
  const may = returnActions(r)
  const swap = r.kind === 'exchange'
  const claim = r.kind === 'warranty'
  if ((swap || claim) && !more) return { steps: [], computer: null }

  const soldOut = swap && more?.exchange?.soldOut === true
  const offering = r.status === 'requested' && (r.offer !== null || soldOut)
  const write = can('orders.write')
  const replace = swap && more !== null && maySendNew(r, more)
  // An exchange is paid back only when its new item cannot go out, as in the admin.
  const settles =
    may.resolve &&
    !claim &&
    (!swap || (!more?.newOrder && (r.preferredResolution !== 'exchange' || soldOut)))

  const steps: ReturnStep[] = []
  if (write && may.approve && !offering) steps.push('approve')
  if (write && may.receive) steps.push('receive')
  if (write && can('drafts.write') && replace) steps.push('replace')
  if (can('orders.refund') && settles && r.refundablePaise > 0) steps.push('refund')
  if (can('orders.fulfil') && may.arrangePickup) steps.push('arrange')
  if (write && may.reject && !offering && !more?.newOrder) steps.push('decline')

  const computer = offering
    ? 'offer'
    : may.resolve && claim
      ? 'warranty'
      : may.resolve && feeDue(r)
        ? 'fee'
        : settles
          ? 'settle'
          : null
  return { steps, computer }
}

/** "razorpay" as a name: "Razorpay"; "gift_card" becomes "Gift card". */
export function gatewayName(provider: string): string {
  return provider.charAt(0).toUpperCase() + provider.slice(1).replaceAll('_', ' ')
}

/** The gateways a refund can go back through; none means it can only be written down. */
export function refundGateways(payments: { provider: string }[]): string[] {
  return [...new Set(payments.map((p) => p.provider).filter((p) => !NO_GATEWAY.has(p)))].map(
    gatewayName,
  )
}
