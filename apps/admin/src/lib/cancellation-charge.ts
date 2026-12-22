/** SOURCE OF TRUTH: CancellationChargeDraft, previewChargePaise, chargeInput — WHAT: Cancel order's "Keep a cancellation charge" as typed (percent or rupees), its live preview and what is sent / WHY: the dialog shows the same split the server will make (`cancellationChargePaise` in core) */
import { parseRupees } from '@commerce/money'

export type ChargeMode = 'percent' | 'amount'

/** What staff typed: the switch, Percent or Amount, and the number as text. */
export type CancellationChargeDraft = { on: boolean; mode: ChargeMode; typed: string }

/** Off, ready to keep 5% when switched on (owner, 22 Dec 2026). */
export const CHARGE_OFF: CancellationChargeDraft = { on: false, mode: 'percent', typed: '5' }

/**
 * The charge in paise the server would keep, or null while what is typed is not above nothing
 * and below the whole amount. A percent rounds to whole paise, as `cancellationChargePaise` does.
 */
export function previewChargePaise(
  draft: CancellationChargeDraft,
  refundablePaise: number,
): number | null {
  let paise: number | null
  if (draft.mode === 'percent') {
    const pct = Number(draft.typed)
    paise =
      draft.typed.trim() && Number.isFinite(pct) && pct > 0 && pct < 100
        ? Math.round((refundablePaise * pct) / 100)
        : null
  } else {
    paise = parseRupees(draft.typed)
  }
  if (paise === null || paise <= 0 || paise >= refundablePaise) return null
  return paise
}

/** The cancel call's `cancellationCharge`: the percent itself, or the typed rupees in paise. */
export function chargeInput(
  draft: CancellationChargeDraft,
): { percent: number } | { amountPaise: number } | undefined {
  if (!draft.on) return undefined
  if (draft.mode === 'percent') return { percent: Number(draft.typed) }
  const paise = parseRupees(draft.typed)
  return paise === null ? undefined : { amountPaise: paise }
}
