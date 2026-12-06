/** SOURCE OF TRUTH: render queue cap — WHAT: who may join the line, prefetches first out, the busy page / WHY: 170 waiting renders ran the storefront out of heap on 6 Dec 2026 */
import { describe, expect, it } from 'vitest'
import {
  admission,
  BUSY_RETRY_S,
  busyPageHtml,
  busyResponse,
  isSpeculative,
  noteShed,
  OVERLOAD_WAIT_MS,
} from './render-admission'
import {
  BUSY_WAIT_MS,
  DEFAULT_RENDER_QUEUE_MAX,
  isRenderBusy,
  PRIORITY,
  queueLimits,
  RenderBusyError,
  RenderGate,
  RequestSlot,
} from './render-gate'

/** A clock the test moves by hand. */
function clock(start = 1_000_000) {
  let t = start
  return { now: () => t, tick: (ms: number) => (t += ms) }
}

/** A gate with one slot taken and `n` waiters in line (never served: the slot is never freed). */
async function gateWithLine(n: number, now: () => number = Date.now) {
  const gate = new RenderGate(1, now)
  await gate.acquire(PRIORITY.visitor)
  for (let i = 0; i < n; i++) void gate.acquire(PRIORITY.visitor).catch(() => undefined)
  return gate
}

const limits = queueLimits(undefined)

describe('queueLimits', () => {
  it('defaults to 24 for visitors and 4x that for shoppers', () => {
    expect(limits).toEqual({ soft: DEFAULT_RENDER_QUEUE_MAX, hard: DEFAULT_RENDER_QUEUE_MAX * 4 })
    expect(queueLimits(10)).toEqual({ soft: 10, hard: 40 })
  })

  it('0 turns the cap off', () => {
    expect(queueLimits(0)).toEqual({ soft: Infinity, hard: Infinity })
  })
})

describe('admission', () => {
  const ask = (
    gate: RenderGate,
    priority: (typeof PRIORITY)[keyof typeof PRIORITY],
    speculative = false,
    l = limits,
  ) => admission({ gate, limits: l, priority, speculative })

  it('lets everyone in, prefetches too, while nobody waits', async () => {
    const gate = await gateWithLine(0)
    for (const p of Object.values(PRIORITY)) {
      expect(ask(gate, p)).toBe('queue')
      expect(ask(gate, p, true)).toBe('queue')
    }
  })

  it('sheds a prefetch as soon as one request waits, before any visitor', async () => {
    const gate = await gateWithLine(1)
    expect(ask(gate, PRIORITY.visitor, true)).toBe('shed')
    expect(ask(gate, PRIORITY.shopper, true)).toBe('shed')
    expect(ask(gate, PRIORITY.visitor)).toBe('queue')
  })

  it('sheds visitors once the line reaches the cap, but keeps shoppers in', async () => {
    const gate = await gateWithLine(DEFAULT_RENDER_QUEUE_MAX - 1)
    expect(ask(gate, PRIORITY.visitor)).toBe('queue')
    void gate.acquire(PRIORITY.visitor).catch(() => undefined)
    expect(ask(gate, PRIORITY.visitor)).toBe('shed')
    expect(ask(gate, PRIORITY.bot)).toBe('shed')
    expect(ask(gate, PRIORITY.shopper)).toBe('queue')
  })

  it('sheds shoppers too at the hard cap', async () => {
    const gate = await gateWithLine(limits.hard)
    expect(ask(gate, PRIORITY.shopper)).toBe('shed')
  })

  it('sheds visitors once the oldest has waited 15 s, however short the line', async () => {
    const c = clock()
    const gate = await gateWithLine(2, c.now)
    c.tick(OVERLOAD_WAIT_MS - 1)
    expect(ask(gate, PRIORITY.visitor)).toBe('queue')
    c.tick(1)
    expect(ask(gate, PRIORITY.visitor)).toBe('shed')
    expect(ask(gate, PRIORITY.shopper)).toBe('queue')
  })

  it('sheds crawlers once anyone has waited 5 s, as before', async () => {
    const c = clock()
    const gate = await gateWithLine(1, c.now)
    expect(ask(gate, PRIORITY.bot)).toBe('queue')
    c.tick(BUSY_WAIT_MS)
    expect(ask(gate, PRIORITY.bot)).toBe('shed')
    expect(ask(gate, PRIORITY.visitor)).toBe('queue')
  })

  it('with the cap off keeps visitors in, but still sheds prefetches', async () => {
    const c = clock()
    const gate = await gateWithLine(200, c.now)
    c.tick(60_000)
    const off = queueLimits(0)
    expect(ask(gate, PRIORITY.visitor, false, off)).toBe('queue')
    expect(ask(gate, PRIORITY.visitor, true, off)).toBe('shed')
  })
})

describe('RenderGate caps', () => {
  it('refuses a no-wait request at once when no slot is free, and serves it when one is', async () => {
    const gate = new RenderGate(1)
    const release = await gate.acquire(PRIORITY.visitor, undefined, true)
    const refused = gate.acquire(PRIORITY.visitor, undefined, true)
    await expect(refused).rejects.toBeInstanceOf(RenderBusyError)
    await refused.catch((e: unknown) => expect(isRenderBusy(e)).toBe(true))
    expect(gate.stats()).toMatchObject({ running: 1, queued: 0 })
    release()
  })

  it('never lets the line grow past its hard cap, shoppers included', async () => {
    const gate = new RenderGate(1, Date.now, 2)
    await gate.acquire(PRIORITY.visitor)
    void gate.acquire(PRIORITY.shopper)
    void gate.acquire(PRIORITY.shopper)
    await expect(gate.acquire(PRIORITY.shopper)).rejects.toBeInstanceOf(RenderBusyError)
    expect(gate.stats().queued).toBe(2)
  })

  it('a no-wait request slot draws cached parts and fails a miss fast', async () => {
    const gate = new RenderGate(1)
    await gate.acquire(PRIORITY.visitor)
    const slot = new RequestSlot(gate, PRIORITY.visitor, undefined, true)
    await expect(slot.run(async () => 'drawn')).rejects.toBeInstanceOf(RenderBusyError)
    expect(gate.stats().queued).toBe(0)
  })
})

describe('isSpeculative', () => {
  it.each([
    [{ 'next-router-prefetch': '1' }],
    [{ 'next-router-segment-prefetch': '/_tree' }],
    [{ 'sec-purpose': 'prefetch' }],
    [{ 'sec-purpose': 'prefetch;prerender' }],
    [{ purpose: 'prefetch' }],
    [{ 'x-moz': 'prefetch' }],
  ])('treats %j as a prefetch', (h) => {
    expect(isSpeculative(new Headers(h))).toBe(true)
  })

  it('treats an ordinary navigation as none', () => {
    expect(
      isSpeculative(new Headers({ 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })),
    ).toBe(false)
  })
})

describe('the busy answer', () => {
  it('is a small 503 that retries itself', async () => {
    const res = busyResponse()
    expect(res.status).toBe(503)
    expect(res.headers.get('retry-after')).toBe(String(BUSY_RETRY_S))
    expect(res.headers.get('cache-control')).toBe('no-store')
    const html = await res.text()
    expect(html).toContain(`http-equiv="refresh" content="${BUSY_RETRY_S}"`)
    expect(html).not.toMatch(/<script|<link|<img/)
    expect(new TextEncoder().encode(busyPageHtml()).length).toBeLessThan(1024)
  })

  it('has no body for HEAD', async () => {
    expect(await busyResponse('HEAD').text()).toBe('')
  })
})

describe('noteShed', () => {
  it('counts every shed and logs the first, then once per window', async () => {
    const gate = await gateWithLine(1)
    const state = { lastLogAt: 0 }
    const req = { path: '/pages/faq', headers: new Headers({ 'sec-purpose': 'prefetch' }) }
    expect(noteShed(gate, state, req, 100_000)).toMatchObject({
      path: '/pages/faq',
      secPurpose: 'prefetch',
      shed: 1,
    })
    expect(noteShed(gate, state, req, 105_000)).toBeNull()
    expect(noteShed(gate, state, req, 110_000)).toMatchObject({ shed: 3 })
    expect(gate.stats().shed).toBe(3)
  })
})
