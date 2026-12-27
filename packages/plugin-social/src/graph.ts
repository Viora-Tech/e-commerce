/** SOURCE OF TRUTH: Social posting's Meta Graph client — WHAT: the platform Meta app from env, every Graph call signed with appsecret_proof, Meta's error fields and its usage headers / WHY: one place that talks to graph.facebook.com, so tests mock `fetch` once and the version never drifts from Sales channels */
import { createHmac } from 'node:crypto'
import { META_GRAPH_VERSION } from '@commerce/core/meta-graph-version'
import { MetaGraphError } from './meta-error'

export const GRAPH_BASE = `${process.env.META_GRAPH_BASE_URL || 'https://graph.facebook.com'}/${META_GRAPH_VERSION}`

/**
 * The platform's Meta app (2698025377367158). `configId` is the Facebook Login for Business
 * configuration "Koomerce social" (`META_SOCIAL_CONFIG_ID`); until the owner creates it the
 * Connect button stays hidden, while publishing with already saved tokens needs only the app.
 */
export type SocialMetaApp = { appId: string; appSecret: string; configId: string | null }

export function socialMetaApp(env: Record<string, string | undefined>): SocialMetaApp | null {
  const appId = env.META_APP_ID?.trim()
  const appSecret = env.META_APP_SECRET?.trim()
  if (!appId || !appSecret) return null
  return { appId, appSecret, configId: env.META_SOCIAL_CONFIG_ID?.trim() || null }
}

type GraphErrorBody = {
  error?: {
    message?: string
    code?: number
    error_subcode?: number
    is_transient?: boolean
    error_user_msg?: string
  }
}

type GraphResult<T> = { data: T; usage: number }

export type GraphClient = {
  get<T>(path: string, token: string, params?: Record<string, string>): Promise<GraphResult<T>>
  post<T>(path: string, token: string, form?: Record<string, string>): Promise<GraphResult<T>>
}

export const appSecretProof = (token: string, appSecret: string) =>
  createHmac('sha256', appSecret).update(token).digest('hex')

/**
 * The highest percentage Meta reports in `X-App-Usage` or `X-Business-Use-Case-Usage`
 * (call count, CPU time, total time). 0 when neither header is there or readable.
 */
export function usageFromHeaders(headers: { get(name: string): string | null }): number {
  const numbers: number[] = []
  const collect = (v: unknown) => {
    if (!v || typeof v !== 'object') return
    for (const key of ['call_count', 'total_cputime', 'total_time']) {
      const n = (v as Record<string, unknown>)[key]
      if (typeof n === 'number' && Number.isFinite(n)) numbers.push(n)
    }
  }
  const parse = (raw: string | null): unknown => {
    if (!raw) return null
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  }
  collect(parse(headers.get('x-app-usage')))
  const business = parse(headers.get('x-business-use-case-usage'))
  if (business && typeof business === 'object') {
    for (const list of Object.values(business as Record<string, unknown>)) {
      if (Array.isArray(list)) for (const entry of list) collect(entry)
    }
  }
  return numbers.length ? Math.max(...numbers) : 0
}

export function graphClient(
  fetchImpl: typeof fetch,
  app: Pick<SocialMetaApp, 'appSecret'>,
): GraphClient {
  const send = async <T>(url: string, init: RequestInit): Promise<GraphResult<T>> => {
    let res: Response
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30_000) })
    } catch {
      throw new MetaGraphError('Could not reach Meta', 0, null, null, true)
    }
    const body = (await res.json().catch(() => ({}))) as T & GraphErrorBody
    if (!res.ok || body.error) {
      const e = body.error ?? {}
      throw new MetaGraphError(
        (e.error_user_msg || e.message || `Meta answered ${res.status}`).slice(0, 300),
        res.status,
        typeof e.code === 'number' ? e.code : null,
        typeof e.error_subcode === 'number' ? e.error_subcode : null,
        e.is_transient === true,
      )
    }
    return { data: body, usage: usageFromHeaders(res.headers) }
  }
  const signed = (token: string, extra: Record<string, string> = {}) => ({
    ...extra,
    access_token: token,
    appsecret_proof: appSecretProof(token, app.appSecret),
  })
  return {
    get: (path, token, params = {}) =>
      send(`${GRAPH_BASE}/${path}?${new URLSearchParams(signed(token, params))}`, {}),
    post: (path, token, form = {}) =>
      send(`${GRAPH_BASE}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(signed(token, form)),
      }),
  }
}
