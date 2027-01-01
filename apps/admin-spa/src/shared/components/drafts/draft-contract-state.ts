/** What a company's signed contract changes on a new draft order, and how it is taken back. */
import type { api } from '@/lib/api-client'
import type { DraftFormState } from './draft-form-state'

export type DraftContractTerms = NonNullable<
  Awaited<ReturnType<typeof api.companyContracts.draftTerms>>
>

/** What the contract set on the form so far, so a price or terms the staff picked stay theirs. */
export type AppliedContract = {
  contractId: string | null
  /** The terms the contract filled in; null when the staff had picked their own. */
  paymentTerms: string | null
  /** By line key: the price before, and the contract's. A line is priced once. */
  lines: Record<string, { before: number; price: number }>
}

export const NOTHING_APPLIED: AppliedContract = { contractId: null, paymentTerms: null, lines: {} }

type Result = { next: Partial<DraftFormState> | null; applied: AppliedContract }

/**
 * Puts `terms` on the form: the payment terms when none are picked, and the contract's price on
 * each line that is new since the last time. A line whose price changed while the answer was on
 * its way (`asked`) keeps it. Another customer's contract, or none, first takes back what is
 * still as the earlier contract left it.
 */
export function applyDraftContract(
  form: DraftFormState,
  applied: AppliedContract,
  terms: DraftContractTerms | null,
  asked: Record<string, number>,
): Result {
  const same = terms !== null && terms.contractId === applied.contractId
  let { paymentTerms, lines } = form
  let kept = applied
  if (!same) {
    lines = lines.map((l) => {
      const was = applied.lines[l.key]
      return was && l.unitPricePaise === was.price ? { ...l, unitPricePaise: was.before } : l
    })
    if (applied.paymentTerms !== null && paymentTerms === applied.paymentTerms) paymentTerms = ''
    kept = NOTHING_APPLIED
    if (terms) {
      const fills = paymentTerms === ''
      if (fills) paymentTerms = terms.paymentTerms
      kept = {
        contractId: terms.contractId,
        paymentTerms: fills ? terms.paymentTerms : null,
        lines: {},
      }
    }
  }
  if (terms) {
    const prices = new Map(terms.prices.map((p) => [p.variantId, p.pricePaise]))
    // A line taken off and added again is a new line.
    const onForm = new Set(lines.map((l) => l.key))
    const priced = Object.fromEntries(
      Object.entries(kept.lines).filter(([lineKey]) => onForm.has(lineKey)),
    )
    lines = lines.map((l) => {
      const price = prices.get(l.variantId)
      const before = l.unitPricePaise
      // Not asked about yet: added after the question, so the next answer prices it.
      if (price === undefined || priced[l.key] || asked[l.key] === undefined) return l
      const typed = !applied.lines[l.key] && asked[l.key] !== before
      priced[l.key] = { before, price: typed ? before : price }
      return typed ? l : { ...l, unitPricePaise: price }
    })
    kept = { ...kept, lines: priced }
  }
  const changed =
    paymentTerms !== form.paymentTerms ||
    lines.some((l, i) => l.unitPricePaise !== form.lines[i]?.unitPricePaise)
  return { next: changed ? { paymentTerms, lines } : null, applied: kept }
}
