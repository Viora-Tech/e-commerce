import 'server-only'
import {
  parseRazorpayEmiPlans,
  type RazorpayEmiBankTerms,
  razorpayMethodsUrl,
} from '@commerce/plugin-emi/offer'

/**
 * The merchant's card EMI banks for the EMI & pay later app's "Card EMI" tab, read from
 * Razorpay's public Methods API with the store's key id (`razorpay-plans.ts` in plugin-emi).
 * Same caching as `snapmint-terms.ts`: kept per key id for a few hours, a failure for a short
 * while; a product page waits at most `WAIT_MS` and shows Razorpay as an estimate (or Razorpay's
 * own widget) meanwhile, while the read finishes in the background and fills the cache.
 */

const KEEP_MS = 6 * 60 * 60_000
const KEEP_FAILED_MS = 10 * 60_000
const WAIT_MS = 1_500
const READ_TIMEOUT_MS = 10_000

/**
 * Razorpay's Methods API, or `RAZORPAY_API_BASE` (`methods?key_id=…` is added to it) so tests
 * and parity runs read a local fake instead.
 */
function methodsUrl(keyId: string | null): string | null {
  const url = razorpayMethodsUrl(keyId)
  const base = process.env.RAZORPAY_API_BASE
  return url && base && keyId ? `${base}methods?key_id=${keyId}` : url
}

type Kept = { at: number; banks: RazorpayEmiBankTerms[] | null; ok: boolean }

const kept = new Map<string, Kept>()
const pending = new Map<string, Promise<RazorpayEmiBankTerms[] | null>>()

async function readBanks(keyId: string, url: string): Promise<RazorpayEmiBankTerms[] | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      cache: 'no-store',
    })
    const banks = res.ok ? parseRazorpayEmiPlans(await res.json()) : null
    kept.set(keyId, { at: Date.now(), banks, ok: banks !== null })
    return banks
  } catch {
    kept.set(keyId, { at: Date.now(), banks: null, ok: false })
    return null
  } finally {
    pending.delete(keyId)
  }
}

function fresh(hit: Kept | undefined): boolean {
  return !!hit && Date.now() - hit.at < (hit.ok ? KEEP_MS : KEEP_FAILED_MS)
}

function start(keyId: string, url: string): Promise<RazorpayEmiBankTerms[] | null> {
  let run = pending.get(keyId)
  if (!run) {
    run = readBanks(keyId, url)
    pending.set(keyId, run)
  }
  return run
}

/** The merchant's card EMI banks, or null when they cannot be read. */
export async function razorpayEmiBanks(
  keyId: string | null,
): Promise<RazorpayEmiBankTerms[] | null> {
  const url = methodsUrl(keyId)
  if (!url || !keyId) return null
  const hit = kept.get(keyId)
  if (hit && fresh(hit)) return hit.banks
  const run = start(keyId, url)
  // A stale copy answers at once while the new read runs.
  if (hit?.ok) return hit.banks
  return Promise.race([run, waited()])
}

/** The banks if this process already has them, never waiting (product tiles in lists). */
export function keptRazorpayEmiBanks(keyId: string | null): RazorpayEmiBankTerms[] | null {
  const url = methodsUrl(keyId)
  if (!url || !keyId) return null
  const hit = kept.get(keyId)
  if (hit && fresh(hit)) return hit.banks
  void start(keyId, url)
  return hit?.ok ? hit.banks : null
}

function waited(): Promise<null> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(null), WAIT_MS).unref?.()
  })
}
