/**
 * Every parity test: no courier lookup may leave this machine.
 *
 * `courierLookupFetch` (packages/shipping/src/courier-connections.ts) talks to couriers over
 * `node:https` directly under Node (kept-open connections), so api-rs's fetch shim never saw it:
 * on 29 Dec the first delivery-live run sent Delhivery, Shipway and RapidShyp rate lookups with
 * the fixtures' fake keys to the real hosts. Here the lookup goes through `fetch` (where the shim
 * points it at the fakes) and, as a second net, any `http(s).request` or `fetch` to a courier or
 * payment gateway host throws.
 */
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'
import { vi } from 'vitest'

vi.mock('../../../../packages/shipping/src/courier-connections', () => ({
  courierLookupFetch: ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init)) as typeof fetch,
  openCourierConnections: async () => {},
}))

const COURIER = /(^|\.)(delhivery\.com|shiprocket\.in|rapidshyp\.com|shipway\.com|bluedart\.com|dtdc\.com|ctbsplus\.dtdc\.com|shipsy\.in|shipsy\.io|xpressbees\.com|ekartlogistics\.in|shadowfax\.in|dhl\.com|fedex\.com|shipglobal\.in|indiapost\.gov\.in|data\.gov\.in|razorpay\.com|cashfree\.com|decentro\.tech|snapmint\.com|velocity\.in)$/i

const hostOf = (a: unknown): string => {
  if (typeof a === 'string') return new URL(a).hostname
  if (a instanceof URL) return a.hostname
  const o = a as { hostname?: string; host?: string } | undefined
  return String(o?.hostname ?? o?.host ?? '').replace(/:\d+$/, '')
}

for (const mod of [http, https] as unknown as Record<string, (...a: unknown[]) => unknown>[]) {
  for (const name of ['request', 'get']) {
    const real = mod[name] as (...a: unknown[]) => unknown
    mod[name] = (...args: unknown[]) => {
      const host = hostOf(args[0])
      if (COURIER.test(host)) throw new Error(`parity tests: refusing a real call to ${host}`)
      return real(...args)
    }
  }
}
syncBuiltinESMExports()

// And `fetch`: a courier or payment gateway host never goes out (the courier shim, installed
// later, sends the couriers it fakes to 127.0.0.1 through this).
const realFetch = globalThis.fetch
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input)
  const host = new URL(url).hostname
  if (COURIER.test(host)) return Promise.reject(new Error(`parity tests: refusing a real call to ${host}`))
  return realFetch(input, init)
}) as typeof fetch
