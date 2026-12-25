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
 * The product page never waits long: past `WAIT_MS` it goes on without the plans (estimate),
 * but the read itself carries on in the background (up to `READ_TIMEOUT_MS`) and fills the
 * cache, so the next page has the real plans. Before, one slow first read (a cold dev server
 * compiling the page, a slow TLS handshake) was aborted at 1.5 s and the failure kept for
 * 10 minutes, so pages showed the estimate even though Snapmint answered fine.
 */

const KEEP_MS = 6 * 60 * 60_000
const KEEP_FAILED_MS = 10 * 60_000
/** How long a product page waits for the plans. */
const WAIT_MS = 1_500
/** How long the read itself may take before it counts as failed. */
const READ_TIMEOUT_MS = 10_000

/**
 * Where the plans are read: Snapmint's own server, or `SNAPMINT_SCRIPT_BASE` (the merchant id is
 * added to it) so tests and parity runs read a local fake instead.
 */
function scriptUrl(merchantId: string): string {
  const base = process.env.SNAPMINT_SCRIPT_BASE
  return base ? `${base}${encodeURIComponent(merchantId)}` : snapmintMerchantScriptUrl(merchantId)
}

type Kept = { at: number; terms: SnapmintPlanTerms[] | null; ok: boolean }

const kept = new Map<string, Kept>()
const pending = new Map<string, Promise<SnapmintPlanTerms[] | null>>()

async function readTerms(merchantId: string): Promise<SnapmintPlanTerms[] | null> {
  try {
    const res = await fetch(scriptUrl(merchantId), {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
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
  if (hit?.ok) return hit.terms
  return Promise.race([run, waited()])
}

/**
 * The merchant's Snapmint plans if this process already has them, never waiting: for product
 * tiles in lists (`emi-tiles.ts`), which must not hold a page for Snapmint. On a miss the read
 * starts in the background (as `snapmintPlanTerms` would) and the tiles show the estimate.
 */
export function keptSnapmintPlanTerms(merchantId: string | null): SnapmintPlanTerms[] | null {
  if (!isSnapmintMerchantId(merchantId)) return null
  const hit = kept.get(merchantId)
  if (hit && Date.now() - hit.at < (hit.ok ? KEEP_MS : KEEP_FAILED_MS)) return hit.terms
  if (!pending.has(merchantId)) pending.set(merchantId, readTerms(merchantId))
  return hit?.ok ? hit.terms : null
}

/** Null after `WAIT_MS`: the page goes on with the estimate while the read finishes. */
function waited(): Promise<null> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(null), WAIT_MS).unref?.()
  })
}
