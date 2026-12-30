/**
 * Parity cases for api-rs `store.verifyStorage` / `store.testStorageConnection`
 * (src/procs/storage_verify.rs): the real TS storage providers (`S3StorageProvider`,
 * `R2StorageProvider`, the AWS SDK inside them) run their `verifyCredentials()` against a local
 * fake bucket that answers each case's scripted responses, then the browser upload check
 * (`checkBrowserUploads` from packages/api/src/services/media.service.ts, copied below because that
 * file pulls in the database). Writes `src/procs/storage_verify_cases.json`: per case the scripted
 * answers, the requests the fake saw (method and path) and what TS answered (`{ ok, message }`).
 * `cargo test storage_verify` replays every case against a Rust fake and compares.
 *
 *   TS_ROOT=<a checkout with node_modules> bun --no-env-file apps/api-rs/tools/storage_verify_gen.ts
 *
 * TS_ROOT defaults to this repo; a worktree without node_modules can point it at the main checkout.
 * No database, no real bucket: every request goes to 127.0.0.1.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const here = import.meta.dir
const root = process.env.TS_ROOT ?? join(here, '../../..')
const load = async <T>(pkg: string, from: string): Promise<T> =>
  (await import(Bun.resolveSync(pkg, join(root, from)))) as T

type Resp = { status: number; body?: string; headers?: Record<string, string> }
type Case = {
  name: string
  provider: 's3' | 'r2'
  ops: Partial<Record<'PUT' | 'HEAD' | 'DELETE' | 'OPTIONS', Resp[]>>
}

const ADMIN_ORIGIN = 'http://localhost:3200'
const xml = (code: string, message?: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code>${message === undefined ? '' : `<Message>${message}</Message>`}<RequestId>REQ1</RequestId></Error>`
const okCors: Resp = { status: 200, headers: { 'access-control-allow-origin': ADMIN_ORIGIN } }

const cases: Case[] = [
  { name: 's3 all ok', provider: 's3', ops: { OPTIONS: [okCors] } },
  {
    name: 's3 cors star',
    provider: 's3',
    ops: { OPTIONS: [{ status: 200, headers: { 'access-control-allow-origin': '*' } }] },
  },
  { name: 's3 cors missing', provider: 's3', ops: { OPTIONS: [{ status: 200 }] } },
  {
    name: 's3 cors 403',
    provider: 's3',
    ops: { OPTIONS: [{ status: 403, headers: { 'access-control-allow-origin': ADMIN_ORIGIN } }] },
  },
  {
    name: 's3 cors other origin',
    provider: 's3',
    ops: {
      OPTIONS: [
        { status: 200, headers: { 'access-control-allow-origin': 'https://elsewhere.example' } },
      ],
    },
  },
  {
    name: 's3 no such bucket',
    provider: 's3',
    ops: {
      PUT: [{ status: 404, body: xml('NoSuchBucket', 'The specified bucket does not exist') }],
    },
  },
  {
    name: 's3 bad key id',
    provider: 's3',
    ops: {
      PUT: [
        {
          status: 403,
          body: xml(
            'InvalidAccessKeyId',
            'The AWS Access Key Id you provided does not exist in our records.',
          ),
        },
      ],
    },
  },
  {
    name: 's3 bad secret',
    provider: 's3',
    ops: {
      PUT: [
        {
          status: 403,
          body: xml('SignatureDoesNotMatch', 'The request signature we calculated does not match'),
        },
      ],
    },
  },
  {
    name: 's3 access denied',
    provider: 's3',
    ops: { PUT: [{ status: 403, body: xml('AccessDenied', 'Access Denied') }] },
  },
  {
    name: 's3 wrong region redirect',
    provider: 's3',
    ops: {
      PUT: [
        {
          status: 301,
          body: xml(
            'PermanentRedirect',
            'The bucket you are attempting to access must be addressed using the specified endpoint.',
          ),
        },
      ],
    },
  },
  {
    name: 's3 header malformed',
    provider: 's3',
    ops: {
      PUT: [
        {
          status: 400,
          body: xml(
            'AuthorizationHeaderMalformed',
            "The authorization header is malformed; the region 'ap-south-1' is wrong",
          ),
        },
      ],
    },
  },
  {
    name: 's3 other code',
    provider: 's3',
    ops: {
      PUT: [
        { status: 400, body: xml('InvalidArgument', 'Bad &amp; &lt;odd&gt; &quot;thing&quot;') },
      ],
    },
  },
  {
    name: 's3 code without message',
    provider: 's3',
    ops: { PUT: [{ status: 400, body: xml('InvalidRequest') }] },
  },
  { name: 's3 put 403 empty', provider: 's3', ops: { PUT: [{ status: 403 }] } },
  { name: 's3 put 404 empty', provider: 's3', ops: { PUT: [{ status: 404 }] } },
  { name: 's3 head 403', provider: 's3', ops: { HEAD: [{ status: 403 }], OPTIONS: [okCors] } },
  { name: 's3 head 404', provider: 's3', ops: { HEAD: [{ status: 404 }], OPTIONS: [okCors] } },
  {
    name: 's3 put 500 three times',
    provider: 's3',
    ops: {
      PUT: [
        {
          status: 500,
          body: xml('InternalError', 'We encountered an internal error. Please try again.'),
        },
      ],
    },
  },
  {
    name: 's3 put 503 then ok',
    provider: 's3',
    ops: {
      PUT: [
        { status: 503, body: xml('SlowDown', 'Please reduce your request rate.') },
        { status: 200 },
      ],
      OPTIONS: [okCors],
    },
  },
  {
    name: 's3 delete fails',
    provider: 's3',
    ops: {
      DELETE: [{ status: 403, body: xml('AccessDenied', 'Access Denied') }],
      OPTIONS: [okCors],
    },
  },
  { name: 'r2 all ok', provider: 'r2', ops: { OPTIONS: [okCors] } },
  { name: 'r2 cors missing', provider: 'r2', ops: { OPTIONS: [{ status: 204 }] } },
  { name: 'r2 bucket 404', provider: 'r2', ops: { HEAD: [{ status: 404 }] } },
  { name: 'r2 bucket 403', provider: 'r2', ops: { HEAD: [{ status: 403 }] } },
  { name: 'r2 bucket 400', provider: 'r2', ops: { HEAD: [{ status: 400 }] } },
  { name: 'r2 bucket 301', provider: 'r2', ops: { HEAD: [{ status: 301 }] } },
]

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g

let current: Case = cases[0] as Case
let counts: Record<string, number> = {}
let log: string[][] = []
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(req) {
    const url = new URL(req.url)
    await req.arrayBuffer()
    const m = req.method as keyof Case['ops']
    log.push([req.method, decodeURIComponent(url.pathname).replace(UUID, '<uuid>')])
    const list = current.ops[m] ?? [{ status: m === 'DELETE' ? 204 : 200 }]
    const n = counts[m] ?? 0
    counts[m] = n + 1
    const r = list[Math.min(n, list.length - 1)] as Resp
    return new Response(r.body ?? null, {
      status: r.status,
      headers: { ...(r.body ? { 'content-type': 'application/xml' } : {}), ...(r.headers ?? {}) },
    })
  },
})
const FAKE = `http://127.0.0.1:${server.port}`

const { S3StorageProvider } = await load<typeof import('@commerce/storage-s3')>(
  '@commerce/storage-s3',
  'packages/api',
)
const { R2StorageProvider } = await load<typeof import('@commerce/storage-r2')>(
  '@commerce/storage-r2',
  'packages/api',
)
const { makeS3CompatClient } = await load<typeof import('@commerce/storage-s3-compat')>(
  '@commerce/storage-s3-compat',
  'packages/storage-s3',
)
/**
 * The client is built here, pointed at the fake, path style (what `S3_ENDPOINT_OVERRIDE` does in
 * `makeS3CompatClient`): a checkout whose storage code predates that env var must still never
 * reach a real bucket.
 */
const localClient = (region: string) =>
  makeS3CompatClient({
    region,
    accessKeyId: 'AKIAPARITYFAKE000001',
    secretAccessKey: 'parity-fake-secret-not-a-real-key',
    endpoint: FAKE,
    forcePathStyle: true,
  })

export const S3_CONFIG = {
  accessKeyId: 'AKIAPARITYFAKE000001',
  secretAccessKey: 'parity-fake-secret-not-a-real-key',
  region: 'ap-south-1',
  bucket: 'parity-bucket',
  pathPrefix: 'waimers',
}
export const R2_CONFIG = {
  accountId: '0123456789abcdef0123456789abcdef',
  accessKeyId: 'AKIAPARITYFAKE000001',
  secretAccessKey: 'parity-fake-secret-not-a-real-key',
  bucket: 'parity-r2',
  publicBaseUrl: 'https://pub-parity.r2.dev',
}

// ---- copied from packages/api/src/services/media.service.ts (keep in step) ----
const CORS_CHECK_TIMEOUT_MS = 10_000
function corsRuleFor(origin: string): string {
  return JSON.stringify(
    [
      {
        AllowedOrigins: [origin],
        AllowedMethods: ['GET', 'PUT', 'HEAD'],
        AllowedHeaders: ['*'],
        ExposeHeaders: ['ETag'],
        MaxAgeSeconds: 3600,
      },
    ],
    null,
    2,
  )
}
type P = InstanceType<typeof S3StorageProvider> | InstanceType<typeof R2StorageProvider>
async function checkBrowserUploads(provider: P, origin: string) {
  const signed = await provider.presignUpload({
    key: `cors-check/${crypto.randomUUID()}.txt`,
    contentType: 'text/plain',
    size: 1,
  })
  if (!/^https?:\/\//.test(signed.url) || new URL(signed.url).origin === origin)
    return { ok: true as const }
  const res = await fetch(signed.url, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': signed.method,
      'Access-Control-Request-Headers': Object.keys(signed.headers).join(',') || 'content-type',
    },
    signal: AbortSignal.timeout(CORS_CHECK_TIMEOUT_MS),
  })
  const allowed = res.headers.get('access-control-allow-origin')
  if (res.ok && (allowed === origin || allowed === '*')) return { ok: true as const }
  return {
    ok: false as const,
    message: `Connected, but uploads from your browser are blocked. Add this CORS rule to the bucket (bucket settings, CORS policy), then test again:
${corsRuleFor(origin)}`,
  }
}
async function verifyWithUploads(provider: P) {
  const creds = await provider.verifyCredentials()
  if (!creds.ok) return creds
  const uploads = await checkBrowserUploads(provider, ADMIN_ORIGIN).catch(() => ({
    ok: true as const,
  }))
  return uploads.ok ? creds : uploads
}
// ---- end of copy ----

const out: unknown[] = []
for (const c of cases) {
  current = c
  counts = {}
  log = []
  const provider =
    c.provider === 's3'
      ? new S3StorageProvider(S3_CONFIG, { client: localClient(S3_CONFIG.region) })
      : new R2StorageProvider(R2_CONFIG, { client: localClient('auto') })
  const answer = await verifyWithUploads(provider)
  if (log.length === 0) throw new Error(`${c.name}: the fake saw no request`)
  out.push({ ...c, origin: ADMIN_ORIGIN, requests: log, answer })
  console.log(c.name, JSON.stringify(answer).slice(0, 140))
}
server.stop(true)
writeFileSync(
  join(here, '../src/procs/storage_verify_cases.json'),
  `${JSON.stringify(out, null, 1)}\n`,
)
