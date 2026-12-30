import { os } from '@orpc/server'
import { RPCHandler } from '@orpc/server/fetch'
import { BatchHandlerPlugin } from '@orpc/server/plugins'
import { describe, expect, it } from 'vitest'
import { callViaApiRs } from './call'
import {
  apiRsEnv,
  apiRsInterceptor,
  procedurePath,
  sendBatch,
  sendSingle,
  UNSURE,
  UNSURE_MESSAGE,
} from './forward'

const isRead = (p: string) => p !== 'orders.refund'
const on = apiRsEnv(
  { API_RS_URL: 'http://127.0.0.1:4640/', API_RS_PATHS: 'orders.list, orders.tiles' },
  isRead,
)
// A change listed too: never run again in TS once it may have reached Rust.
const withWrite = apiRsEnv(
  { API_RS_URL: 'http://127.0.0.1:4640/', API_RS_PATHS: 'orders.list, orders.refund' },
  isRead,
)
const off = apiRsEnv({ API_RS_URL: 'http://127.0.0.1:4640' })

// A tiny router standing in for appRouter: TS answers say where they came from.
const router = {
  orders: {
    list: os.handler(() => ({ from: 'ts-list' })),
    tiles: os.handler(() => ({ from: 'ts-tiles' })),
    refund: os.handler(() => ({ from: 'ts-refund' })),
  },
}

type Sent = {
  url: string
  headers: Headers
  body: { url: string; method: string; body: unknown }[]
}

/** A fake api-rs: answers each batch item with `answer(path)` (null = fallback). */
function fakeRust(answer: (path: string) => { status?: number; body: unknown } | null) {
  const sent: Sent[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Sent['body']
    sent.push({ url, headers: new Headers(init.headers), body })
    const items = body.map((it, index) => {
      const path = new URL(it.url).pathname.replace('/api/rpc/', '').split('/').join('.')
      const a = answer(path)
      return a
        ? { index, status: a.status ?? 200, body: a.body }
        : { index, status: 501, headers: { 'x-api-rs': 'fallback' }, body: 'api-rs fallback: x' }
    })
    return new Response(JSON.stringify(items.reverse()), {
      status: 207,
      headers: { 'x-api-rs': '1' },
    })
  }) as unknown as typeof fetch
  return { sent, fetcher }
}

const handlerWith = (fetcher: typeof fetch, env = on) =>
  new RPCHandler(router, {
    plugins: [new BatchHandlerPlugin()],
    rootInterceptors: [apiRsInterceptor(env, fetcher) as never],
  })

const cookie = 'better-auth.session_token=x'
const single = (path: string, json: unknown = {}) =>
  new Request(`http://admin.test/api/rpc/${path}`, {
    method: 'POST',
    body: JSON.stringify({ json }),
    headers: { cookie, 'content-type': 'application/json' },
  })
const batch = (paths: string[], mode: 'buffered' | 'streaming' = 'buffered') =>
  new Request('http://admin.test/api/rpc/__batch__', {
    method: 'POST',
    body: JSON.stringify(
      paths.map((p) => ({ url: `http://admin.test/api/rpc/${p}`, body: { json: { p } } })),
    ),
    headers: { cookie, 'content-type': 'application/json', 'x-orpc-batch': mode },
  })

describe('api-rs hook', () => {
  it('reads procedure paths and never takes the batch route as a procedure', () => {
    expect(procedurePath('/api/rpc/orders/list')).toBe('orders.list')
    expect(procedurePath('/api/rpc/__batch__')).toBeNull()
    expect(procedurePath('/api/rpc/../x')).toBeNull()
    expect(procedurePath('/other/orders/list')).toBeNull()
    expect(apiRsEnv({}).url).toBeNull()
    expect(apiRsEnv({ API_RS_URL: 'ftp://x' }).url).toBeNull()
  })

  it('is off unless both the URL and the paths are set', async () => {
    const { sent, fetcher } = fakeRust(() => ({ body: { json: 'rust', meta: [] } }))
    const { response } = await handlerWith(fetcher, off).handle(single('orders/list'), {
      prefix: '/api/rpc',
    })
    expect(await response?.json()).toEqual({ json: { from: 'ts-list' } })
    expect(sent).toHaveLength(0)
  })

  it("uses Rust's answer for a single listed call, error or not, with the caller's cookie", async () => {
    const { sent, fetcher } = fakeRust(() => ({
      status: 403,
      body: { json: { code: 'FORBIDDEN' }, meta: [] },
    }))
    const { response } = await handlerWith(fetcher).handle(single('orders/list', { page: 2 }), {
      prefix: '/api/rpc',
    })
    expect(response?.status).toBe(403)
    expect(await response?.json()).toEqual({ json: { code: 'FORBIDDEN' }, meta: [] })
    expect(sent[0]?.url).toBe('http://127.0.0.1:4640/api/rpc/__batch__')
    expect(sent[0]?.headers.get('cookie')).toBe(cookie)
    expect(sent[0]?.headers.get('x-orpc-batch')).toBe('buffered')
    expect(sent[0]?.body[0]?.body).toEqual({ json: { page: 2 } })
  })

  it('splits a batch: Rust answers listed items, TS the rest and the fallbacks, in one answer', async () => {
    const { sent, fetcher } = fakeRust((p) =>
      p === 'orders.list' ? { body: { json: 'rust-list', meta: [] } } : null,
    )
    const { response } = await handlerWith(fetcher).handle(
      batch(['orders.list', 'orders.refund', 'orders.tiles'].map((p) => p.replace('.', '/'))),
      { prefix: '/api/rpc' },
    )
    expect(response?.status).toBe(207)
    const items = (
      (await response?.json()) as { index: number; status?: number; body: unknown }[]
    ).sort((a, b) => a.index - b.index)
    expect(items.map((i) => i.body)).toEqual([
      { json: 'rust-list', meta: [] },
      { json: { from: 'ts-refund' } },
      { json: { from: 'ts-tiles' } }, // Rust fell back on this one
    ])
    // Both listed items went to Rust in ONE request; the unlisted one never did.
    expect(sent).toHaveLength(1)
    expect(sent[0]?.body.map((b) => b.url)).toEqual([
      'http://admin.test/api/rpc/orders/list',
      'http://admin.test/api/rpc/orders/tiles',
    ])
  })

  it('keeps the streaming batch format', async () => {
    const { fetcher } = fakeRust(() => ({ body: { json: 'rust', meta: [] } }))
    const { response } = await handlerWith(fetcher).handle(
      batch(['orders/list', 'orders/refund'], 'streaming'),
      {
        prefix: '/api/rpc',
      },
    )
    expect(response?.headers.get('content-type')).toContain('text/event-stream')
    const text = await response?.text()
    expect(text).toContain('"json":"rust"')
    expect(text).toContain('"from":"ts-refund"')
  })

  it('falls back to TS on a network error or a non-api-rs answer', async () => {
    const boom = (async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    const r1 = await handlerWith(boom).handle(single('orders/tiles'), { prefix: '/api/rpc' })
    expect(await r1.response?.json()).toEqual({ json: { from: 'ts-tiles' } })
    const html = (async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch
    expect(
      await sendBatch(
        [{ url: 'http://a/api/rpc/orders/list', method: 'POST', headers: {}, body: {} }],
        on,
        html,
      ),
    ).toEqual([null])
  })

  it('a change is never run again in TS after a timeout or network error', async () => {
    const boom = (async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    expect(
      await sendBatch(
        [{ url: 'http://a/api/rpc/orders/refund', method: 'POST', headers: {}, body: {} }],
        on,
        boom,
      ),
    ).toEqual([UNSURE])
    const r = await handlerWith(boom, withWrite).handle(single('orders/refund'), {
      prefix: '/api/rpc',
    })
    expect(r.response?.status).toBe(503)
    expect(await r.response?.json()).toMatchObject({
      json: { code: 'SERVICE_UNAVAILABLE', message: UNSURE_MESSAGE },
    })
    // A read in the same state still falls back.
    const r2 = await handlerWith(boom, withWrite).handle(single('orders/list'), {
      prefix: '/api/rpc',
    })
    expect(await r2.response?.json()).toEqual({ json: { from: 'ts-list' } })
    // Server-side: the change throws 503, the read runs in TS.
    const headers = new Headers({ cookie })
    await expect(
      callViaApiRs(router, router.orders.refund, {}, headers, withWrite, boom),
    ).rejects.toMatchObject({ status: 503 })
    expect(
      await callViaApiRs(router, router.orders.list, {}, headers, withWrite, boom),
    ).toBeUndefined()
    // An explicit fallback from Rust still runs the change in TS (Rust did nothing).
    const fb = fakeRust(() => null)
    const r3 = await handlerWith(fb.fetcher, withWrite).handle(single('orders/refund'), {
      prefix: '/api/rpc',
    })
    expect(await r3.response?.json()).toEqual({ json: { from: 'ts-refund' } })
    expect(withWrite.writeTimeoutMs).toBe(70_000)
  })

  it('server-side call: Rust output deserialised (dates), errors thrown, fallbacks undefined', async () => {
    const headers = new Headers({ cookie })
    const ok = fakeRust(() => ({
      body: { json: { at: '2026-12-24T10:00:00.000Z' }, meta: [[1, 'at']] },
    }))
    const r = await callViaApiRs(router, router.orders.list, { page: 1 }, headers, on, ok.fetcher)
    expect(r?.output).toEqual({ at: new Date('2026-12-24T10:00:00.000Z') })
    expect(ok.sent[0]?.body[0]?.url).toBe('http://admin.internal/api/rpc/orders/list')
    const denied = fakeRust(() => ({
      status: 403,
      body: { json: { defined: false, code: 'FORBIDDEN', status: 403, message: 'no' }, meta: [] },
    }))
    await expect(
      callViaApiRs(router, router.orders.list, {}, headers, on, denied.fetcher),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    })
    const fb = fakeRust(() => null)
    expect(
      await callViaApiRs(router, router.orders.list, {}, headers, on, fb.fetcher),
    ).toBeUndefined()
    // Unlisted procedure, Date input: never sent.
    expect(
      await callViaApiRs(router, router.orders.refund, {}, headers, on, ok.fetcher),
    ).toBeUndefined()
    expect(
      await callViaApiRs(router, router.orders.list, { d: new Date() }, headers, on, ok.fetcher),
    ).toBeUndefined()
    expect(ok.sent).toHaveLength(1)
  })
})

describe('api-rs hook: file procedures', () => {
  const fileEnv = apiRsEnv({
    API_RS_URL: 'http://127.0.0.1:4640',
    API_RS_PATHS: 'redirects.exportCsv, orders.list',
  })
  const fileRouter = {
    redirects: {
      exportCsv: os.handler(() => new File(['from,ts'], 'ts.csv', { type: 'text/csv' })),
    },
    orders: { list: os.handler(() => ({ from: 'ts-list' })) },
  }
  const handler = (fetcher: typeof fetch) =>
    new RPCHandler(fileRouter, {
      plugins: [new BatchHandlerPlugin()],
      rootInterceptors: [apiRsInterceptor(fileEnv, fetcher) as never],
    })
  /** A fake api-rs single-call endpoint; `null` = fallback. */
  const rustFile = (file: File | null) => {
    const sent: { url: string; headers: Headers; body: unknown }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      sent.push({
        url,
        headers: new Headers(init.headers),
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      })
      if (!file)
        return new Response('api-rs fallback: x', {
          status: 501,
          headers: { 'x-api-rs': 'fallback' },
        })
      const form = new FormData()
      form.set('data', JSON.stringify({ json: {}, maps: [[]] }))
      form.set('0', file)
      return new Response(form, { status: 200, headers: { 'x-api-rs': '1' } })
    }) as unknown as typeof fetch
    return { sent, fetcher }
  }

  it("sends a listed file procedure to api-rs on its own and passes Rust's file on", async () => {
    const { sent, fetcher } = rustFile(
      new File(['from,rust'], 'rust.csv', { type: 'text/csv;charset=utf-8' }),
    )
    const { response } = await handler(fetcher).handle(single('redirects/exportCsv'), {
      prefix: '/api/rpc',
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.url).toBe('http://127.0.0.1:4640/api/rpc/redirects/exportCsv')
    expect(sent[0]?.headers.get('cookie')).toBe(cookie)
    expect(sent[0]?.headers.get('x-orpc-batch')).toBeNull()
    expect(sent[0]?.body).toEqual({ json: {} })
    expect(response?.headers.get('content-type')).toContain('multipart/form-data')
    const file = (await response?.formData())?.get('0') as File
    expect(file.name).toBe('rust.csv')
    expect(await file.text()).toBe('from,rust')
  })

  it('answers from TS when api-rs falls back, and keeps other listed calls batched', async () => {
    const fb = rustFile(null)
    const { response } = await handler(fb.fetcher).handle(single('redirects/exportCsv'), {
      prefix: '/api/rpc',
    })
    const file = (await response?.formData())?.get('0') as File
    expect(await file.text()).toBe('from,ts')
    const batched = fakeRust(() => ({ body: { json: 'rust-list', meta: [] } }))
    await handler(batched.fetcher).handle(single('orders/list'), { prefix: '/api/rpc' })
    expect(batched.sent[0]?.url).toBe('http://127.0.0.1:4640/api/rpc/__batch__')
    const html = (async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch
    expect(
      await sendSingle(
        'redirects.exportCsv',
        { url: '', method: 'POST', headers: {}, body: {} },
        fileEnv,
        html,
      ),
    ).toBeNull()
  })
})

describe('calls that send a file (multipart)', () => {
  const formEnv = apiRsEnv(
    { API_RS_URL: 'http://127.0.0.1:4640', API_RS_PATHS: 'purchaseDocuments.upload' },
    () => false,
  )
  const formRouter = {
    purchaseDocuments: {
      upload: os.handler(({ input }) => ({
        from: 'ts',
        name: ((input as { file?: File }).file as File | undefined)?.name ?? null,
      })),
    },
  }
  const handler = (fetcher: typeof fetch) =>
    new RPCHandler(formRouter, {
      plugins: [new BatchHandlerPlugin()],
      rootInterceptors: [apiRsInterceptor(formEnv, fetcher) as never],
    })
  const upload = () => {
    const form = new FormData()
    form.set(
      'data',
      JSON.stringify({ json: { kind: 'other', file: {} }, meta: [], maps: [['file']] }),
    )
    form.set('0', new File(['%PDF-1'], 'bill.pdf', { type: 'application/pdf' }))
    return new Request('http://admin.test/api/rpc/purchaseDocuments/upload', {
      method: 'POST',
      body: form,
      headers: { cookie },
    })
  }
  const rust = (answer: 'ok' | 'fallback' | 'throw') => {
    const sent: { url: string; headers: Headers; body: unknown }[] = []
    const fetcher = (async (url: string, init: RequestInit) => {
      sent.push({ url, headers: new Headers(init.headers), body: init.body })
      if (answer === 'throw') throw new Error('socket hang up')
      if (answer === 'fallback')
        return new Response('api-rs fallback: x', {
          status: 501,
          headers: { 'x-api-rs': 'fallback' },
        })
      return new Response(JSON.stringify({ json: { from: 'rust' } }), {
        headers: { 'x-api-rs': '1', 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    return { sent, fetcher }
  }

  it('sends the form to api-rs on its own and uses its answer', async () => {
    const r = rust('ok')
    const { response } = await handler(r.fetcher).handle(upload(), { prefix: '/api/rpc' })
    expect(r.sent).toHaveLength(1)
    expect(r.sent[0]?.url).toBe('http://127.0.0.1:4640/api/rpc/purchaseDocuments/upload')
    expect(r.sent[0]?.headers.get('cookie')).toBe(cookie)
    expect(r.sent[0]?.headers.get('content-type')).toBeNull()
    const form = r.sent[0]?.body as FormData
    expect(form).toBeInstanceOf(FormData)
    expect(((form.get('0') as File) ?? null)?.name).toBe('bill.pdf')
    expect(await response?.json()).toEqual({ json: { from: 'rust' } })
  })

  it('runs TS with the same file when api-rs falls back', async () => {
    const r = rust('fallback')
    const { response } = await handler(r.fetcher).handle(upload(), { prefix: '/api/rpc' })
    expect(await response?.json()).toEqual({ json: { from: 'ts', name: 'bill.pdf' } })
  })

  it('never runs TS again once the upload may have reached Rust', async () => {
    const r = rust('throw')
    const { response } = await handler(r.fetcher).handle(upload(), { prefix: '/api/rpc' })
    expect(response?.status).toBe(503)
  })
})
