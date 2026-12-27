/**
 * A fake S3 for the parity sweep (never a real bucket): path-style `/<bucket>/<key>` PUT, HEAD,
 * GET and DELETE on an in-memory map, every request's AWS SigV4 checked against the test keys
 * (header auth as the SDK and api-rs send it, query auth for a presigned PUT). TS reaches it through
 * `S3_ENDPOINT_OVERRIDE` (packages/storage-s3-compat makeS3CompatClient), api-rs through the same
 * env (src/procs/storage.rs).
 *
 *   bun --no-env-file apps/api-rs/tools/fake_s3.ts            # port FAKE_S3_PORT, default 4673
 *   import { startFakeS3 } from './fake_s3'                   # in the sweep
 *
 * Control routes: GET /__log (the requests since the last take, then cleared), POST /__reset,
 * PUT /__seed/<bucket>/<key> (an object as if the browser had uploaded it; content-type from the
 * request). The log has method, key, auth kind, whether the signature held, the content type and
 * cache control sent, and the body's SHA-256: what both sides must send alike.
 */
import { createHash, createHmac } from 'node:crypto'

export const FAKE_S3_KEYS = { accessKeyId: 'AKIAPARITYFAKE000001', secretAccessKey: 'parity-fake-secret-not-a-real-key' }

type Obj = { body: Uint8Array; contentType: string | null }
export type FakeS3Entry = { method: string; key: string; auth: 'header' | 'query' | 'none'; signed: boolean; contentType: string | null; cacheControl: string | null; bodySha: string | null; status: number }

const hmac = (k: Buffer | string, d: string) => createHmac('sha256', k).update(d).digest()
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex')
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

function signature(secret: string, date: string, region: string, creq: string): string {
  const day = date.slice(0, 8)
  const sts = ['AWS4-HMAC-SHA256', date, `${day}/${region}/s3/aws4_request`, sha(creq)].join('\n')
  let k = hmac(`AWS4${secret}`, day)
  k = hmac(k, region)
  k = hmac(k, 's3')
  k = hmac(k, 'aws4_request')
  return hmac(k, sts).toString('hex')
}

const canonQuery = (params: [string, string][]) =>
  params
    .map(([k, v]) => [enc(k), enc(v)] as const)
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')

/** Whether the request's SigV4 (header or presigned query) holds for the fake keys. */
function verify(req: Request, url: URL, bodySha: string): { auth: FakeS3Entry['auth']; signed: boolean } {
  const header = (n: string) => (req.headers.get(n) ?? '').trim().replace(/\s+/g, ' ')
  // The raw path as sent (already encoded): S3 signs it as is.
  const rawPath = req.url.slice(req.url.indexOf('/', req.url.indexOf('//') + 2)).split('?')[0] as string
  const params = [...url.searchParams.entries()]
  if (url.searchParams.has('X-Amz-Signature')) {
    const signedHeaders = url.searchParams.get('X-Amz-SignedHeaders') ?? ''
    const date = url.searchParams.get('X-Amz-Date') ?? ''
    const cred = (url.searchParams.get('X-Amz-Credential') ?? '').split('/')
    const q = canonQuery(params.filter(([k]) => k !== 'X-Amz-Signature'))
    const ch = signedHeaders.split(';').map((h) => `${h}:${header(h)}\n`).join('')
    const creq = [req.method, rawPath, q, ch, signedHeaders, url.searchParams.get('X-Amz-Content-Sha256') ?? 'UNSIGNED-PAYLOAD'].join('\n')
    const ok = cred[0] === FAKE_S3_KEYS.accessKeyId && signature(FAKE_S3_KEYS.secretAccessKey, date, cred[2] ?? '', creq) === url.searchParams.get('X-Amz-Signature')
    return { auth: 'query', signed: ok }
  }
  const m = /^AWS4-HMAC-SHA256 Credential=([^,]+), ?SignedHeaders=([^,]+), ?Signature=([0-9a-f]+)$/.exec(req.headers.get('authorization') ?? '')
  if (!m) return { auth: 'none', signed: false }
  const cred = (m[1] as string).split('/')
  const signedHeaders = m[2] as string
  const payload = req.headers.get('x-amz-content-sha256') ?? ''
  const payloadOk = payload === 'UNSIGNED-PAYLOAD' || payload.startsWith('STREAMING-') || payload === bodySha
  const ch = signedHeaders.split(';').map((h) => `${h}:${header(h)}\n`).join('')
  const creq = [req.method, rawPath, canonQuery(params), ch, signedHeaders, payload].join('\n')
  const ok = payloadOk && cred[0] === FAKE_S3_KEYS.accessKeyId && signature(FAKE_S3_KEYS.secretAccessKey, header('x-amz-date'), cred[2] ?? '', creq) === m[3]
  return { auth: 'header', signed: ok }
}

export function startFakeS3(port = Number(process.env.FAKE_S3_PORT ?? 4673)) {
  const objects = new Map<string, Obj>()
  let log: FakeS3Entry[] = []
  const server = Bun.serve({
    port,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/__log') {
        const out = log
        log = []
        return Response.json(out)
      }
      if (url.pathname === '/__reset') {
        objects.clear()
        log = []
        return new Response(null, { status: 204 })
      }
      if (url.pathname.startsWith('/__seed/')) {
        const key = decodeURIComponent(url.pathname.slice('/__seed/'.length))
        objects.set(key, { body: new Uint8Array(await req.arrayBuffer()), contentType: req.headers.get('content-type') })
        return new Response(null, { status: 204 })
      }
      const key = decodeURIComponent(url.pathname.slice(1))
      const body = req.method === 'PUT' ? new Uint8Array(await req.arrayBuffer()) : null
      const bodySha = body ? sha(body) : sha('')
      const { auth, signed } = verify(req, url, bodySha)
      const entry: FakeS3Entry = {
        method: req.method,
        key,
        auth,
        signed,
        contentType: req.method === 'PUT' ? req.headers.get('content-type') : null,
        cacheControl: req.headers.get('cache-control'),
        bodySha: body ? bodySha : null,
        status: 0,
      }
      const answer = (status: number, init?: ResponseInit & { body?: BodyInit | null }) => {
        entry.status = status
        log.push(entry)
        return new Response(init?.body ?? null, { ...init, status })
      }
      if (!signed) return answer(403, { body: '<Error><Code>SignatureDoesNotMatch</Code></Error>' })
      const found = objects.get(key)
      if (req.method === 'PUT' && body) {
        objects.set(key, { body, contentType: req.headers.get('content-type') })
        return answer(200, { headers: { etag: `"${sha(body).slice(0, 32)}"` } })
      }
      if (req.method === 'HEAD') {
        if (!found) return answer(404)
        return answer(200, { headers: { 'content-length': String(found.body.byteLength), ...(found.contentType ? { 'content-type': found.contentType } : {}) } })
      }
      if (req.method === 'GET') {
        if (!found) return answer(404, { body: '<Error><Code>NoSuchKey</Code></Error>' })
        return answer(200, { body: found.body, headers: found.contentType ? { 'content-type': found.contentType } : {} })
      }
      if (req.method === 'DELETE') {
        objects.delete(key)
        return answer(204)
      }
      return answer(405)
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
    take: async (): Promise<FakeS3Entry[]> => (await fetch(`http://127.0.0.1:${server.port}/__log`)).json() as Promise<FakeS3Entry[]>,
    seed: (key: string, body: Uint8Array, contentType: string) => {
      objects.set(key, { body, contentType })
    },
    has: (key: string) => objects.has(key),
  }
}

if (import.meta.main) {
  const s = startFakeS3()
  console.log(`fake S3 on ${s.url}`)
}
