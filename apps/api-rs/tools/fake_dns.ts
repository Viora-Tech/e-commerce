/**
 * A local DNS server for parity runs (never a real resolver): UDP on 127.0.0.1, answering A, CNAME
 * and TXT questions from the table below, NXDOMAIN for any other name, SERVFAIL for names that
 * start with `servfail.` or contain `-servfail.`. Both sides ask it: TS through DOMAIN_DNS_SERVER
 * (core domains/dns-provider.ts `systemResolver`), api-rs through the same env (domains_rs.rs).
 *
 * Only `*.example.test` / `*.test` names are in the table; nothing is ever forwarded.
 * Every TXT record is one chunk: Bun's resolveTxt hands a record's chunks back as separate
 * records (Node joins them per record), so multi-chunk records would test Bun, not the port.
 */

/** The fixed verification token the sweep writes on both copies' rows before a verify. */
export const FIXED_TOKEN = 'waimers-verify=pwfixedtoken'
/** What `STOREFRONT_CNAME_TARGET` is during the Cloudflare section. */
export const CNAME_TARGET = 'edge.example.test'

type Zone = { a?: string[]; cname?: string; txt?: string[][] }

const TXT_OK = [[FIXED_TOKEN]]
const ZONES: Record<string, Zone> = {
  // routed through our CNAME, TXT right: created, refreshed, active
  'shop.cf-ok.test': { cname: CNAME_TARGET },
  '_waimers-verify.shop.cf-ok.test': { txt: TXT_OK },
  // held elsewhere at Cloudflare (the fake answers `blocked`)
  'shop.cf-held.test': { cname: CNAME_TARGET },
  '_waimers-verify.shop.cf-held.test': { txt: TXT_OK },
  // CNAME right, no TXT yet: nothing is created
  'shop.cf-notxt.test': { cname: CNAME_TARGET },
  // CNAME elsewhere, TXT right: created, then misconfigured
  'shop.cf-wrong.test': { cname: 'old-host.example.test' },
  '_waimers-verify.shop.cf-wrong.test': { txt: TXT_OK },
  // TXT with another value
  'shop.cf-othertxt.test': { cname: CNAME_TARGET },
  '_waimers-verify.shop.cf-othertxt.test': { txt: [['waimers-verify=someone-else']] },
  // Cloudflare refuses the create (409) and has nothing on a second look
  'shop.cf-refuse.test': { cname: CNAME_TARGET },
  '_waimers-verify.shop.cf-refuse.test': { txt: TXT_OK },
  // the merchant's own Cloudflare proxy: only Cloudflare addresses, TXT right
  'shop.cf-proxied.test': { a: ['104.16.1.1', '104.16.2.2'] },
  '_waimers-verify.shop.cf-proxied.test': { txt: [[`"${FIXED_TOKEN}"`]] },
  // Cloudflare is down for this one (the fake answers 500)
  'shop.cf-down.test': { cname: CNAME_TARGET },
  '_waimers-verify.shop.cf-down.test': { txt: TXT_OK },
  // the portal host of the Cloudflare section's primary domain
  'affiliate.cf-brand.test': { cname: CNAME_TARGET },
  '_waimers-verify.affiliate.cf-brand.test': { txt: TXT_OK },
}

function readName(p: Uint8Array, at: number): [string, number] {
  const labels: string[] = []
  while (at < p.length && p[at] !== 0) {
    const len = p[at] as number
    labels.push(new TextDecoder().decode(p.subarray(at + 1, at + 1 + len)))
    at += 1 + len
  }
  return [labels.join('.').toLowerCase(), at + 1]
}

function encodeName(name: string): number[] {
  const out: number[] = []
  for (const l of name.split('.').filter(Boolean)) {
    const b = new TextEncoder().encode(l)
    out.push(b.length, ...b)
  }
  out.push(0)
  return out
}

const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff]
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]

function record(name: string, type: number, rdata: number[]): number[] {
  return [...encodeName(name), ...u16(type), ...u16(1), ...u32(60), ...u16(rdata.length), ...rdata]
}

/** The answer to one query packet. */
export function answer(q: Uint8Array): Uint8Array {
  const id = [q[0] as number, q[1] as number]
  const [name, end] = readName(q, 12)
  const qtype = ((q[end] as number) << 8) | (q[end + 1] as number)
  const question = Array.from(q.subarray(12, end + 4))
  const reply = (rcode: number, answers: number[][]) =>
    new Uint8Array([...id, 0x81, 0x80 | rcode, ...u16(1), ...u16(answers.length), 0, 0, 0, 0, ...question, ...answers.flat()])
  if (name.startsWith('servfail.') || name.includes('-servfail.')) return reply(2, [])
  const zone = ZONES[name]
  if (!zone) return reply(3, [])
  const answers: number[][] = []
  if (zone.cname && (qtype === 5 || qtype === 1)) {
    answers.push(record(name, 5, encodeName(zone.cname)))
    // An A question follows the chain when the target is in the table (it never is here).
  }
  if (qtype === 1) for (const ip of zone.a ?? []) answers.push(record(name, 1, ip.split('.').map(Number)))
  if (qtype === 16) {
    for (const chunks of zone.txt ?? []) {
      const rdata: number[] = []
      for (const c of chunks) {
        const b = new TextEncoder().encode(c)
        rdata.push(b.length, ...b)
      }
      answers.push(record(name, 16, rdata))
    }
  }
  return reply(0, answers)
}

export async function startFakeDns(port: number) {
  const sock = await Bun.udpSocket({
    hostname: '127.0.0.1',
    port,
    socket: {
      data(s, buf, rport, raddr) {
        try {
          s.send(answer(new Uint8Array(buf)), rport, raddr)
        } catch {
          // a packet we cannot read gets no answer
        }
      },
    },
  })
  return { server: `127.0.0.1:${port}`, stop: () => sock.close() }
}
