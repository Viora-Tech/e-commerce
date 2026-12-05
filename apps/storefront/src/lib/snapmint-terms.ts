import 'server-only'
import {
  isSnapmintMerchantId,
  parseSnapmintPlanTerms,
  type SnapmintPlanTerms,
  snapmintMerchantScriptUrl,
} from '@commerce/plugin-emi/offer'

/**
 * The merchant's Snapmint plans for the EMI & pay later app, read from Snapmint's merchant
 * widget script (`@commerce/plugin-emi/offer`, `snapmint-script.ts`). Kept per merchant id in
 * this process for a few hours, so a product page asks Snapmint at most once in that time; a
 * failed read is kept for a short while and the page shows Snapmint as an estimate meanwhile.
 * The product page never waits long: past the timeout it goes on without the plans.
 */

const KEEP_MS = 6 * 60 * 60_000
const KEEP_FAILED_MS = 10 * 60_000
const TIMEOUT_MS = 1_500

type Kept = { at: number; terms: SnapmintPlanTerms[] | null; ok: boolean }

const kept = new Map<string, Kept>()
const pending = new Map<string, Promise<SnapmintPlanTerms[] | null>>()

async function readTerms(merchantId: string): Promise<SnapmintPlanTerms[] | null> {
  try {
    const res = await fetch(snapmintMerchantScriptUrl(merchantId), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    })
    const terms = res.ok ? parseSnapmintPlanTerms(await res.text()) : null
    kept.set(merchantId, { at: Date.now(), terms, ok: terms !== null })
    return terms
  } catch {
    kept.set(merchantId, { at: Date.now(), terms: null, ok: false })
    return null
  } finally {
    pending.delete(merchantId)
  }
}

/** The merchant's Snapmint plans, or null when they cannot be read (the page then estimates). */
export async function snapmintPlanTerms(
  merchantId: string | null,
): Promise<SnapmintPlanTerms[] | null> {
  if (!isSnapmintMerchantId(merchantId)) return null
  const hit = kept.get(merchantId)
  if (hit && Date.now() - hit.at < (hit.ok ? KEEP_MS : KEEP_FAILED_MS)) return hit.terms
  let run = pending.get(merchantId)
  if (!run) {
    run = readTerms(merchantId)
    pending.set(merchantId, run)
  }
  // A stale copy answers at once while the new read runs.
  return hit?.ok ? hit.terms : run
}
