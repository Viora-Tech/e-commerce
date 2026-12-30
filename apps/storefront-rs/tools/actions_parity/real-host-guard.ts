/**
 * A stricter net than no-real-couriers.setup.ts, for tests that must reach NOTHING but this
 * machine (place-write.parity.test.ts): every `fetch`, `http(s).request` and `http(s).get` to a
 * host that is not loopback throws, and is noted in `contacted` so the test fails on it even when
 * the code swallowed the error. Gateways, couriers, email, WhatsApp, AI, Cloudflare, Google,
 * S3/R2: all of them are non-loopback hosts. (The database speaks Postgres over a socket, not
 * HTTP, and is untouched.)
 */
import http from 'node:http'
import https from 'node:https'
import { syncBuiltinESMExports } from 'node:module'

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|localhost|\[?::1\]?)$/i

export const contacted: string[] = []

const hostOf = (a: unknown): string => {
  if (typeof a === 'string') return new URL(a).hostname
  if (a instanceof URL) return a.hostname
  const o = a as { hostname?: string; host?: string } | undefined
  return String(o?.hostname ?? o?.host ?? '').replace(/:\d+$/, '')
}

let installed = false

export function installRealHostGuard(): void {
  if (installed) return
  installed = true
  for (const mod of [http, https] as unknown as Record<string, (...a: unknown[]) => unknown>[]) {
    for (const name of ['request', 'get']) {
      const real = mod[name] as (...a: unknown[]) => unknown
      mod[name] = (...args: unknown[]) => {
        const host = hostOf(args[0])
        if (host && !LOOPBACK.test(host)) {
          contacted.push(host)
          throw new Error(`test: refusing a real call to ${host}`)
        }
        return real(...args)
      }
    }
  }
  syncBuiltinESMExports()
  const realFetch = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const host = new URL(url).hostname
    if (!LOOPBACK.test(host)) {
      contacted.push(host)
      return Promise.reject(new Error(`test: refusing a real call to ${host}`))
    }
    return realFetch(input, init)
  }) as typeof fetch
}
