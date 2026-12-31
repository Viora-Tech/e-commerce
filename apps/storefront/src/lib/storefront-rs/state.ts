import { type Breaker, honoBreaker } from '../hono-island/route'
import type { RustVerdict } from './route'

/**
 * The Rust server's settings and its breaker, per process, for the proxy (is Rust on, is it
 * resting) and the forward route (how did it answer). No Next imports: the proxy reads it.
 */

const DEFAULT_TIMEOUT_MS = 3000

type Env = {
  url: string | null
  timeoutMs: number
  pages: ReadonlySet<string>
  actions: ReadonlySet<string>
}
let env: Env | null = null

/** A usable `http(s)://` base URL without a trailing slash, else null (Rust off). */
export function rustServiceUrl(raw: string | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return value.replace(/\/+$/, '')
  } catch {
    // A bad value never takes the storefront down: Rust is simply off.
    return null
  }
}

/**
 * `STOREFRONT_RS_PAGES`: the page kinds Rust draws for shoppers (`rustPageKind` names: the
 * `plainKind` ones plus `search`, `cart`, `help`, `cod`, `newsletter`, `unsubscribe`,
 * `review-emails` and `track`; comma separated, e.g. `collection,product`); unset or
 * empty keeps every page on Next.
 */
export function rustPageKinds(raw: string | undefined): ReadonlySet<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean),
  )
}

/** `STOREFRONT_RS_URL`, `STOREFRONT_RS_TIMEOUT_MS` and `STOREFRONT_RS_PAGES`, read once per process. */
export function rustEnv(): Env {
  if (env) return env
  const timeout = Number(process.env.STOREFRONT_RS_TIMEOUT_MS)
  env = {
    url: rustServiceUrl(process.env.STOREFRONT_RS_URL),
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : DEFAULT_TIMEOUT_MS,
    pages: rustPageKinds(process.env.STOREFRONT_RS_PAGES),
    // `STOREFRONT_RS_ACTIONS`: shopper action groups Rust does (`cart`, `delivery`, `drawer`), same reading.
    actions: rustPageKinds(process.env.STOREFRONT_RS_ACTIONS),
  }
  return env
}

// On `globalThis`: the proxy and the forward route are separate bundles in one process.
const STATE_KEY = Symbol.for('commerce.rust-breaker')
function breakerState(): Breaker {
  const g = globalThis as unknown as Record<symbol, Breaker | undefined>
  g[STATE_KEY] ??= { failures: 0, restUntil: 0 }
  return g[STATE_KEY]
}

/** The breaker is open: these files stay on Next for now (5 failures in a row rest it 30 s). */
export const rustResting = (): boolean => honoBreaker(breakerState(), Date.now()).resting()

/** Counts one answer toward the breaker. */
export const noteRust = (verdict: RustVerdict): void =>
  honoBreaker(breakerState(), Date.now()).note(verdict)
