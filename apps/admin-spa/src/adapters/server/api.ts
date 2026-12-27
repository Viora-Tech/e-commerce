/**
 * `@/lib/api` for the SPA: the Next server pages' `call(appRouter.x.y, input, { context })`
 * runs in the browser as the same oRPC procedure over `/api/rpc` (the admin's own client).
 * `appRouter` here only records the procedure's path; `serverContext` has nothing to carry,
 * because the browser sends the member's cookie itself.
 */
import type { appRouter as RouterType } from '@commerce/api'
import type { call as orpcCall } from '@orpc/server'
import { api } from '@/lib/api-client'

const PATH = Symbol('procedure path')

type PathNode = { [PATH]: string[] }

/** A stand-in for a router node: any property is the next path step. */
function node(path: string[]): unknown {
  return new Proxy(() => undefined, {
    get: (_target, key) => {
      if (key === PATH) return path
      if (typeof key === 'symbol' || key === 'then') return undefined
      return node([...path, key])
    },
  })
}

export const appRouter = node([]) as typeof RouterType

/** One procedure call through the browser client, by the path `appRouter` recorded. */
async function callInBrowser(procedure: unknown, input?: unknown): Promise<unknown> {
  const path = (procedure as PathNode)[PATH]
  let fn: unknown = api
  for (const key of path) fn = (fn as Record<string, unknown>)[key]
  return (fn as (i: unknown) => Promise<unknown>)(input)
}

export const call = callInBrowser as unknown as typeof orpcCall

/** Nothing to build in the browser; kept so `{ context: await serverContext() }` still reads. */
// biome-ignore lint/suspicious/noExplicitAny: stands in for the server's context type, which the browser never builds.
export async function serverContext(): Promise<any> {
  return {}
}

/** The server page helpers that build the router's host; never used in the browser. */
export function apiHost(): never {
  throw new Error('apiHost is server only')
}
