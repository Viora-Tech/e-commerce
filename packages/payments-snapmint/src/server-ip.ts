/**
 * SOURCE OF TRUTH KEYWORDS: snapmintServerIp, Snapmint x-forwarded-for
 * WHAT:  Our server's own public IPv4 address, for Visibility V2's `x-forwarded-for` header.
 * WHY:   Snapmint (24 Dec 2026): that header must carry our server's IP, the one they
 *        allow-listed, not the shopper's. `SNAPMINT_SERVER_IP` sets it; otherwise we ask once
 *        over IPv4 (the same way the visibility call connects) and keep the answer.
 * WHERE: SnapmintProvider.checkAvailability (snapmint.ts).
 */
import { isIp } from './cart'
import { ipv4Fetch } from './ipv4-fetch'

const LOOKUP_URL = 'https://api.ipify.org'
const LOOKUP_TIMEOUT_MS = 3_000
/** A failed lookup is tried again after this, so one bad moment does not stick. */
const RETRY_AFTER_MS = 5 * 60_000

let known: string | null = null
let failedAt = 0
let pending: Promise<string | null> | null = null

async function lookUp(fetchImpl: typeof fetch): Promise<string | null> {
  try {
    const res = await fetchImpl(LOOKUP_URL, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
    const ip = res.ok ? (await res.text()).trim() : ''
    if (isIp(ip)) return ip
  } catch {
    // Fall through: the visibility call goes without the header.
  }
  return null
}

/** Null when it cannot be found: the call then goes without the header. */
export async function snapmintServerIp(
  fetchImpl: typeof fetch = ipv4Fetch,
): Promise<string | null> {
  const set = process.env.SNAPMINT_SERVER_IP?.trim()
  if (set && isIp(set)) return set
  if (known) return known
  if (failedAt && Date.now() - failedAt < RETRY_AFTER_MS) return null
  pending ??= lookUp(fetchImpl).then((ip) => {
    pending = null
    if (ip) known = ip
    else failedAt = Date.now()
    return ip
  })
  return pending
}
