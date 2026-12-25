/**
 * Server-side calls through api-rs (Rust plan step 4, OFF by default). Admin pages and server
 * actions call procedures in-process (`lib/api.ts` → `call`), not over HTTP; for a procedure in
 * `API_RS_PATHS` (with `API_RS_URL` set) this asks api-rs first, with the render's own cookie,
 * and answers like the in-process call would: the output deserialised like oRPC's client, or
 * the same `ORPCError`. Anything Rust does not answer itself (fallback, network error, timeout,
 * an input with Dates or files) returns `undefined` and the caller runs the TS procedure.
 */

import { isReadPath } from '@commerce/api'
import { ORPCError } from '@orpc/client'
import { StandardRPCJsonSerializer } from '@orpc/client/standard'
import { isProcedure } from '@orpc/server'
import { apiRsEnv, passHeaders, sendBatch, UNSURE, UNSURE_MESSAGE } from './forward'

type Env = ReturnType<typeof apiRsEnv>
const serializer = new StandardRPCJsonSerializer()
let paths: WeakMap<object, string> | null = null

/** `orders.list` for `appRouter.orders.list`, from one walk of the router. */
export function pathOf(router: object, procedure: object): string | undefined {
  if (!paths) {
    const map = new WeakMap<object, string>()
    const walk = (node: unknown, at: string[]) => {
      if (!node || typeof node !== 'object') return
      if (isProcedure(node)) return void map.set(node, at.join('.'))
      for (const [k, v] of Object.entries(node)) walk(v, [...at, k])
    }
    walk(router, [])
    paths = map
  }
  return paths.get(procedure)
}

export type RustCall = { output: unknown } | undefined

/** api-rs's answer for this in-process call, or undefined to run it in TS. */
export async function callViaApiRs(
  router: object,
  procedure: object,
  input: unknown,
  headers: Headers | undefined,
  env: Env = apiRsEnv(process.env, isReadPath),
  fetcher: typeof fetch = fetch,
): Promise<RustCall> {
  if (!env.url || env.paths.size === 0 || !headers) return undefined
  const path = pathOf(router, procedure)
  if (!path || !env.paths.has(path)) return undefined
  const [json, meta, , blobs] = serializer.serialize(input)
  if (meta.length > 0 || blobs.length > 0) return undefined
  const write = !env.isRead(path)
  const [answer] = await sendBatch(
    [
      {
        url: `http://admin.internal/api/rpc/${path.split('.').join('/')}`,
        method: 'POST',
        headers: passHeaders(headers),
        body: { json, meta: [] },
      },
    ],
    env,
    fetcher,
    write ? env.writeTimeoutMs : env.timeoutMs,
  )
  // A change that may have reached Rust is never run again in TS (it may have saved or moved money).
  if (answer === UNSURE) {
    if (write) throw new ORPCError('SERVICE_UNAVAILABLE', { status: 503, message: UNSURE_MESSAGE })
    return undefined
  }
  if (!answer) return undefined
  const body = answer.body as { json?: unknown; meta?: unknown } | null
  if (!body || typeof body !== 'object' || !('json' in body)) return undefined
  const value = serializer.deserialize(body.json as never, (body.meta ?? []) as never)
  if (answer.status >= 400) {
    const e = value as { code?: string; status?: number; message?: string; data?: unknown }
    throw new ORPCError(e.code ?? 'INTERNAL_SERVER_ERROR', {
      status: e.status ?? answer.status,
      message: e.message,
      data: e.data,
    })
  }
  return { output: value }
}
