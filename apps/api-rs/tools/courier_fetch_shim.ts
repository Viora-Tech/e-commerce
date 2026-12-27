/**
 * Points the TS side's courier calls at the local fake (`courier_fake.ts`), the way api-rs does
 * with `API_RS_COURIER_FAKE`: same path and query, the intended host in `x-courier-host`.
 * TS's requests carry `x-courier-side: ts` so the fake can tell them from api-rs's.
 * A courier host no fake claims is refused, so a test can never reach a real courier; any other
 * host goes through untouched (the other sweep sections behave as before).
 *
 *   installCourierFetchShim(fake.url, hosts)   // before the TS router runs
 */

/** Every courier API domain the adapters in packages/shipping-* talk to. */
const COURIER_DOMAINS = [
  'delhivery.com',
  'shiprocket.in',
  'rapidshyp.com',
  // RapidShyp's label files.
  'rapidshyp-labels.s3.ap-south-1.amazonaws.com',
  'shipway.com',
  // India Post's PIN directory.
  'data.gov.in',
  'bluedart.com',
  'dtdc.com',
  'shipsy.in',
  'shipsy.io',
  'ctbsplus.dtdc.com',
  'xpressbees.com',
  'ekartlogistics.in',
  'shadowfax.in',
  'dhl.com',
  'fedex.com',
  'shipglobal.in',
  'indiapost.gov.in',
]

const isCourierHost = (host: string) => COURIER_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))

export function installCourierFetchShim(fakeUrl: string, hosts: readonly string[]) {
  const real = globalThis.fetch
  const shim = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null
    const url = new URL(req ? req.url : String(input))
    if (!hosts.includes(url.host)) {
      if (isCourierHost(url.hostname)) throw new Error(`courier fetch shim: refusing a real call to ${url.host}`)
      return real(input, init)
    }
    const headers = new Headers(init?.headers ?? req?.headers)
    headers.set('x-courier-host', url.host)
    headers.set('x-courier-side', 'ts')
    return real(`${fakeUrl}${url.pathname}${url.search}`, { ...init, method: init?.method ?? req?.method, headers, body: init?.body ?? (req ? await req.text() : undefined) })
  }) as typeof fetch
  globalThis.fetch = shim
  return () => {
    globalThis.fetch = real
  }
}
