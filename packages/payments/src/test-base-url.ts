/**
 * SOURCE OF TRUTH KEYWORDS: testBaseUrl, <NAME>_BASE_URL
 * WHAT:  A gateway's test base URL from the environment (the parity sweep points the adapters at
 *        local fakes), or undefined.
 * WHY:   With NODE_ENV=production only a loopback address is taken, so a stray variable on the
 *        live server can never send payment calls (and keys) to another host. api-rs reads the
 *        same variables with the same rule (kit_writes_money2.rs `test_base`).
 * WHERE: The request helpers of payments-razorpay, -cashfree, -snapmint, -velocity, -decentro.
 */
const LOOPBACK = /^[a-z][a-z0-9+.-]*:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?([/?#]|$)/i

export function testBaseUrl(name: string): string | undefined {
  const value = process.env[name]
  if (!value) return undefined
  if (process.env.NODE_ENV === 'production' && !LOOPBACK.test(value)) return undefined
  return value.replace(/\/+$/, '')
}
