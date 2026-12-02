import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/fetch'
import { BatchLinkPlugin } from '@orpc/client/plugins'
import type { RouterClient } from '@orpc/server'
import type { AppRouter } from './routers/_app'

export type ApiClient = RouterClient<AppRouter>

/** Runs around every call the client makes, e.g. to reword the errors it throws. */
export type ApiClientInterceptor = NonNullable<
  ConstructorParameters<typeof RPCLink>[0]['interceptors']
>[number]

/**
 * Procedures that answer with a stream (an async iterator). The batch protocol answers each call
 * once, so these always go as their own request.
 */
const STREAMING_PATHS = new Set(['ai.assistant'])

/**
 * Procedures that answer with a file (or an object holding one). oRPC's batch handler refuses a
 * file inside a batch response, so a download called in the same tick as another read (the
 * purchase document review loads `review` and `download` together) failed with a bare 500.
 * These always go as their own request. A file procedure missing from this list still works:
 * the client retries it once on its own (`retryFileUnbatched`), at the cost of running it twice.
 */
export const FILE_PATHS = new Set([
  'purchaseDocuments.download',
  'purchaseOrders.pdf',
  'gstInvoices.download',
  'gstInvoices.bulkDownload',
  'gstInvoices.bulkPrint',
  'gstInvoices.getVersionPdf',
  'gstInvoices.gstr1',
  'gstInvoices.returns.gstr1Json',
  'gstInvoices.returns.gstr1Csv',
  'gstInvoices.returns.gstr3b',
  'gstInvoices.returns.salesRegister',
  'redirects.exportCsv',
  'shipments.label',
  'shipments.labelSheet',
  'shipments.manifestSheet',
  'shipments.indiaPostLabel',
  'storeData.downloadExport',
])

/**
 * The batch handler's refusal of a file answer: a 500 batch item whose body is plain text
 * ("Batch responses do not support file/blob..."), which the client cannot decode, so it arrives
 * as a malformed-response error carrying the batch item (`index`) and no body. An error thrown by
 * a procedure always arrives as a proper RPC error instead, so it is never retried.
 */
function isBatchFileRefusal(err: unknown): boolean {
  const e = err as { status?: number; data?: { index?: unknown; body?: unknown } } | null
  return e?.status === 500 && typeof e.data?.index === 'number' && e.data.body === undefined
}

type Unbatched = { unbatched?: boolean }

/** A file answer the batch refused: send the same call again on its own, once. */
const retryFileUnbatched: ApiClientInterceptor = async ({ next, ...options }) => {
  try {
    return await next()
  } catch (err) {
    if (!isBatchFileRefusal(err) || (options.context as Unbatched | undefined)?.unbatched) throw err
    return next({ ...options, context: { ...options.context, unbatched: true } } as never)
  }
}

export type ApiClientOptions = {
  /**
   * Send calls made in the same tick as one HTTP request (`/__batch__`). The host must run
   * `BatchHandlerPlugin`; each call keeps its own result and error. The admin's RPC route
   * shares one session and membership lookup across a batch, so a page's reads pay it once.
   */
  batch?: boolean
}

export function createApiClient(
  url: string,
  headers?: () => Record<string, string>,
  interceptors: ApiClientInterceptor[] = [],
  options: ApiClientOptions = {},
): ApiClient {
  const plugins = options.batch
    ? [
        new BatchLinkPlugin({
          groups: [{ condition: () => true, context: {} }],
          url: `${url}/__batch__`,
          exclude: ({ path, context }) =>
            STREAMING_PATHS.has(path.join('.')) ||
            FILE_PATHS.has(path.join('.')) ||
            (context as Unbatched | undefined)?.unbatched === true,
        }),
      ]
    : []
  const link = new RPCLink({
    url,
    headers: headers ?? (() => ({})),
    // Outermost, so a retry still passes through the caller's interceptors (error wording).
    interceptors: options.batch ? [retryFileUnbatched, ...interceptors] : interceptors,
    plugins,
  })
  return createORPCClient(link)
}
