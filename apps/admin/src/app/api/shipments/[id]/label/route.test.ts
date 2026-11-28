/** SOURCE OF TRUTH: tests for ./route.ts — a courier that has no label answers a readable 4xx (HTML page or JSON), never a 5xx Cloudflare replaces. */
import { ORPCError } from '@orpc/server'
import { describe, expect, it, vi } from 'vitest'

const call = vi.fn()
/** The router's refusal, as `call` rejects with it (made per call, as the router would). */
const refuse = (make: () => unknown) =>
  call.mockImplementation(async () => {
    throw make()
  })

vi.mock('@/lib/api', () => ({
  appRouter: { shipments: { label: {} } },
  call: (...args: unknown[]) => call(...args),
  serverContext: async () => ({}),
}))
vi.mock('@/lib/request-log', () => ({ withEvlog: <T>(handler: T) => handler }))
vi.mock('@/lib/copy-server', () => ({ getCopy: async <T>(en: T) => en }))
vi.mock('@commerce/observability/logging', () => ({ logger: { error: vi.fn() } }))

/** A browser tab (Print label) asks for HTML; a `fetch` asks for anything. */
const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'

const get = async (accept = BROWSER) => {
  const { GET } = await import('./route')
  return (
    GET as unknown as (r: Request, c: { params: Promise<{ id: string }> }) => Promise<Response>
  )(new Request('http://admin.test/api/shipments/s1/label', { headers: { accept } }), {
    params: Promise.resolve({ id: 's1' }),
  })
}

describe('GET /api/shipments/[id]/label', () => {
  it('a label Delhivery has not made yet is a 409 page that says so, not a 502', async () => {
    refuse(
      () =>
        new ORPCError('BAD_REQUEST', {
          message:
            'Delhivery has no label for #2503 yet. Try again in a minute, or print it from Delhivery One.',
          data: { code: 'label_not_ready', provider: 'delhivery' },
        }),
    )
    const res = await get()
    expect(res.status).toBe(409)
    expect(res.status).toBeLessThan(500)
    expect(res.headers.get('content-type')).toContain('text/html')
    const body = await res.text()
    expect(body).toContain('Delhivery has no label for #2503 yet.')
    expect(body).toContain('Label not ready')
  })

  it('any other courier failure is a 424 page, with the words escaped', async () => {
    refuse(() => new ORPCError('BAD_REQUEST', { message: 'Courier said <b>no</b>' }))
    const res = await get()
    expect(res.status).toBe(424)
    const body = await res.text()
    expect(body).toContain('Courier said &lt;b&gt;no&lt;/b&gt;')
    expect(body).not.toContain('<b>no</b>')
  })

  it("Delhivery's own refusal reaches a fetch as JSON in a 4xx, not a 502", async () => {
    const said =
      'Delhivery did not hand over the label for #2520: Waybill does not belong to this client'
    refuse(() => new ORPCError('BAD_REQUEST', { message: said }))
    const res = await get('*/*')
    expect(res.status).toBe(424)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(await res.json()).toEqual({ error: { code: 'courier', message: said } })
  })

  it('a label not made yet is a 409 JSON answer for a fetch too', async () => {
    refuse(
      () =>
        new ORPCError('BAD_REQUEST', {
          message: 'Delhivery has no label for #2503 yet.',
          data: { code: 'label_not_ready', provider: 'delhivery' },
        }),
    )
    const res = await get('application/json')
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: { code: 'not_ready' } })
  })

  it('no label on file keeps the router sentence in a 404', async () => {
    refuse(() => new ORPCError('NOT_FOUND', { message: 'No label on file for this shipment.' }))
    const res = await get()
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('No label on file for this shipment.')
  })

  it('our own failure is a 422 with our words, never a 5xx or the raw error', async () => {
    refuse(() => new Error('connect ECONNREFUSED 10.0.0.5:5432'))
    const res = await get('*/*')
    expect(res.status).toBe(422)
    const body = (await res.json()) as { error: { code: string; message: string } }
    expect(body.error.code).toBe('unknown')
    expect(body.error.message).not.toContain('ECONNREFUSED')
  })

  it('still serves the PDF when there is one', async () => {
    call.mockResolvedValue(new File([new Uint8Array([0x25, 0x50])], 'label-s1.pdf'))
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
  })
})
