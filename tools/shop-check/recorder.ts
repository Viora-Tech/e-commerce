/**
 * Step runner for the shopper check: names each step, times it, and collects what the browser
 * saw while it ran (console errors, failed same-origin requests, 4xx/5xx answers from the shop).
 * A step's own assertions decide PASS / FAIL; noise seen on the way turns a PASS into WARN, and a
 * same-origin 5xx always fails the step.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'

export type Status = 'PASS' | 'FAIL' | 'WARN' | 'SKIP'

export type StepResult = {
  id: string
  viewport: string
  name: string
  status: Status
  reason: string
  ms: number
  facts: Record<string, unknown>
  consoleErrors: string[]
  badResponses: string[]
  failedRequests: string[]
  screenshot?: string
}

/** Thrown by a step to end it as FAIL (or SKIP) with a short reason. */
export class StepStop extends Error {
  constructor(
    message: string,
    readonly status: Status = 'FAIL',
  ) {
    super(message)
  }
}

export const fail = (reason: string): never => {
  throw new StepStop(reason, 'FAIL')
}
export const skip = (reason: string): never => {
  throw new StepStop(reason, 'SKIP')
}
/** End the step as WARN: it could not check everything, but nothing it checked was wrong. */
export const warn = (reason: string): never => {
  throw new StepStop(reason, 'WARN')
}

type Live = { consoleErrors: string[]; badResponses: string[]; failedRequests: string[] }

export class Recorder {
  readonly results: StepResult[] = []
  private live: Live = { consoleErrors: [], badResponses: [], failedRequests: [] }
  private readonly origin: string

  constructor(
    base: string,
    private readonly outDir: string,
  ) {
    this.origin = new URL(base).origin
    mkdirSync(outDir, { recursive: true })
  }

  /** Listen on a page (call once per page the check opens). */
  watch(page: Page) {
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return
      const where = msg.location()?.url ? ` @ ${shortUrl(msg.location().url, this.origin)}` : ''
      this.live.consoleErrors.push(`${msg.text().slice(0, 300)}${where}`)
    })
    page.on('pageerror', (err) =>
      this.live.consoleErrors.push(`pageerror: ${String(err.message).slice(0, 300)}`),
    )
    page.on('response', (res) => {
      if (res.status() < 400 || !this.sameOrigin(res.url())) return
      const req = res.request()
      const live = this.live
      // A prefetch / prerender the shop sheds while busy (render-admission.ts) is tagged, so it
      // warns instead of failing the step.
      void req
        .allHeaders()
        .catch(() => req.headers())
        .then((h) => {
          const purpose =
            `${h['sec-purpose'] ?? ''} ${h.purpose ?? ''} ${h['next-router-prefetch'] ? 'next-prefetch' : ''}`.trim()
          const tag = [
            req.resourceType(),
            /prefetch|prerender/i.test(purpose) ? `speculative:${purpose}` : '',
          ]
            .filter(Boolean)
            .join(', ')
          live.badResponses.push(
            `${res.status()} ${req.method()} ${shortUrl(res.url(), this.origin)} [${tag}]`,
          )
        })
    })
    page.on('requestfailed', (req) => {
      const why = req.failure()?.errorText ?? ''
      // Navigations and prefetches the page itself cancels are not failures.
      if (!this.sameOrigin(req.url()) || /ERR_ABORTED|NS_BINDING_ABORTED|cancelled/i.test(why))
        return
      this.live.failedRequests.push(`${why} ${req.method()} ${shortUrl(req.url(), this.origin)}`)
    })
  }

  sameOrigin(url: string) {
    try {
      return new URL(url).origin === this.origin
    } catch {
      return false
    }
  }

  /**
   * Run one step. `strict` makes console errors and same-origin 4xx fail the step (the home
   * step), otherwise they only warn.
   */
  async step(
    viewport: string,
    id: string,
    name: string,
    page: Page | null,
    fn: (facts: Record<string, unknown>) => Promise<string | undefined>,
    opts: { strict?: boolean; ignoreResponses?: RegExp } = {},
  ): Promise<StepResult> {
    this.live = { consoleErrors: [], badResponses: [], failedRequests: [] }
    const facts: Record<string, unknown> = {}
    const started = Date.now()
    let status: Status = 'PASS'
    let reason = ''
    try {
      reason = (await fn(facts)) ?? 'ok'
    } catch (err) {
      if (err instanceof StepStop) {
        status = err.status
        reason = err.message
      } else {
        status = 'FAIL'
        reason = `error: ${String((err as Error)?.message ?? err)
          .split('\n')[0]
          .slice(0, 240)}`
      }
    }
    const live = this.live
    const bad = opts.ignoreResponses
      ? live.badResponses.filter((r) => !opts.ignoreResponses?.test(r))
      : live.badResponses
    const fiveHundreds = bad.filter((r) => r.startsWith('5') && !r.includes('speculative:'))
    if (status === 'PASS' || status === 'WARN') {
      if (fiveHundreds.length) {
        status = 'FAIL'
        reason = `${reason}; same-origin 5xx: ${fiveHundreds[0]}`
      } else if (opts.strict && (live.consoleErrors.length || bad.length)) {
        status = 'FAIL'
        reason = `${reason}; ${live.consoleErrors.length} console error(s), ${bad.length} same-origin 4xx/5xx`
      } else if (live.consoleErrors.length || bad.length || live.failedRequests.length) {
        status = 'WARN'
        reason = `${reason} (${live.consoleErrors.length} console error(s), ${bad.length} same-origin 4xx/5xx, ${live.failedRequests.length} failed request(s))`
      }
    }
    const result: StepResult = {
      id,
      viewport,
      name,
      status,
      reason,
      ms: Date.now() - started,
      facts,
      consoleErrors: live.consoleErrors.slice(0, 20),
      badResponses: live.badResponses.slice(0, 20),
      failedRequests: live.failedRequests.slice(0, 20),
    }
    if (status === 'FAIL' && page && !page.isClosed()) {
      const file = join(this.outDir, `${viewport}-${id}.png`)
      try {
        await page.screenshot({ path: file, timeout: 10_000 })
        result.screenshot = file
      } catch {
        // The page may be gone; the reason is still reported.
      }
    }
    this.results.push(result)
    const mark =
      status === 'PASS' ? 'ok  ' : status === 'WARN' ? 'warn' : status === 'SKIP' ? 'skip' : 'FAIL'
    console.log(`[${mark}] ${viewport.padEnd(7)} ${name}: ${reason}`)
    return result
  }
}

export function shortUrl(url: string, origin?: string) {
  try {
    const u = new URL(url)
    const s = `${origin && u.origin === origin ? '' : u.host}${u.pathname}${u.search}`
    return s.length > 140 ? `${s.slice(0, 137)}...` : s
  } catch {
    return url.slice(0, 140)
  }
}
