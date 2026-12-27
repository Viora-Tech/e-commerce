/**
 * Writes the sample-order email previews api-rs answers for Settings → Notifications
 * (`notifications.preview`, `notifications.previewBranding`):
 *
 *   src/procs/emails/preview_shell.json      the card's shell: head + preview line, the header
 *                                            (logo/name and menu), the help box, the footer and
 *                                            its social icons, each in every shape it takes
 *   src/procs/emails/preview_templates.json  per message: the body between header and help box
 *                                            (one per shape: shop address yes/no, WhatsApp yes/no),
 *                                            subject, plain text, WhatsApp text, footer line
 *
 * The emails are React Email (TSX), not MJML: these are rendered by the same `renderEmail` TS uses,
 * with placeholders (`__KSTORE__`, `__KACCENT__`, `__KSHOP__`, dates …) for everything that changes
 * per store or per day. Rust fills them in (`src/procs/email_preview.rs`), HTML-escaped like React.
 *
 * Before it writes anything the script rebuilds every message the way Rust does (`assemble` below
 * mirrors `email_preview.rs` line for line) for several stores (no theme, a full theme with seven
 * socials, light colours, awkward and very long names) and checks the bytes against a real
 * `renderEmail`. A message that does not come out the same is written as `unsupported` (Rust hands
 * it back to TS). Team reports (their own layout) are always unsupported.
 *
 *   bun --no-env-file apps/api-rs/tools/render_preview_emails.ts
 *
 * `EMAIL_TS_ROOT=<checkout>` renders with another checkout's packages (one with node_modules); the
 * JSON still goes next to this script.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = (process.env.EMAIL_TS_ROOT ?? join(import.meta.dir, '../../..')).replaceAll('\\', '/')
const N = `${ROOT}/packages/notifications`
const imp = (p: string) => import(`${N}/src/${p}`)
const { renderEmail, renderWhatsapp } = await imp('templates/index.ts')
const { sampleTemplateDataFor } = await imp('samples-dated.ts')
const { footerReason } = await imp('templates/content-footer.ts')
const { sharedContent } = await imp('templates/content.ts')
const { INTERNAL, REPORTS } = await imp('templates/internal.ts')
const { EmailHeader } = await imp('emails/header.tsx')
const { HelpBox } = await imp('emails/help-box.tsx')
const { EmailFooter } = await imp('emails/footer.tsx')
const { render } = await import(Bun.resolveSync('@react-email/render', N))
const { createElement } = await import(Bun.resolveSync('react', N))

type Brand = Record<string, unknown>
type Data = Record<string, unknown> & { storeName: string; storeAddress?: string }
const labels = sharedContent.layout

const prog = JSON.parse(readFileSync(join(import.meta.dir, '../src/procs/zod/in_notifications_set_message.json'), 'utf8'))
const IDS: string[] = prog.keys[0][1].vals

// ---- placeholders ----
const STORE = '__KSTORE__'
const ACCENT = '#0a1b2c'
const SHOP = 'https://__KSHOP__'
const LOGO = 'https://__KLOGO__'
const WIDTH = 151
const PHONE_WA = '+99887766554433'
const WA_DIGITS = '99887766554433'
const PHONE_SHORT = '+1234'
const BIG = 'font-size:40px;line-height:46px'
const SMALL = 'font-size:34px;line-height:40px'
const MARK = 'data-skip-in-text="true">'
const PAD = '\xA0\u200C\u200B\u200D\u200E\u200F\uFEFF'

/** The sample's date fields (`sampleTemplateDataFor`): token, days ahead, long month. */
const DATES: [string, number, boolean][] = [
  ['D7', 7, false],
  ['D2', 2, false],
  ['D365', 365, false],
  ['D30L', 30, true],
  ['D5', 5, false],
  ['D14', 14, false],
]
function withDateTokens(s: Data): Data {
  const t = (k: string) => `__K${k}__`
  const b = s.balance as Record<string, unknown> | undefined
  const g = s.giftCard as Record<string, unknown> | undefined
  const r = s.review as Record<string, unknown> | undefined
  const p = s.planBill as Record<string, unknown> | undefined
  const po = s.purchaseOrder as Record<string, unknown> | undefined
  return {
    ...s,
    ...(b ? { balance: { ...b, payByLabel: t('D7') } } : {}),
    ...(s.deadlineLabel ? { deadlineLabel: t('D2') } : {}),
    ...(g?.expiresLabel ? { giftCard: { ...g, expiresLabel: t('D365') } } : {}),
    ...(r?.rewardUntil ? { review: { ...r, rewardUntil: t('D30L') } } : {}),
    ...(p?.dueLabel ? { planBill: { ...p, dueLabel: t('D5') } } : {}),
    ...(po?.expectedLabel ? { purchaseOrder: { ...po, expectedLabel: t('D14') } } : {}),
  }
}

// ---- the mirror of email_preview.rs ----
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const unesc = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
const fill = (tpl: string, vals: Record<string, string>) =>
  tpl.replace(/__K([A-Z0-9]+)__/g, (m, k: string) => (k in vals ? (vals[k] as string) : m))
const previewHtml = (raw: string) => {
  const text = raw.substring(0, 150)
  return esc(text) + (text.length >= 150 ? '' : `<div>${PAD.repeat(150 - text.length)}</div>`)
}
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAY = 86_400_000
const IST = 19_800_000
function dateLabel(now: number, days: number, long: boolean): string {
  const d = new Date(now + days * DAY + IST)
  return `${d.getUTCDate()} ${(long ? LONG : SHORT)[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0)
}
function accent(brand: Brand): string {
  const c = typeof brand.colour === 'string' && /^#[0-9a-f]{6}$/i.test(brand.colour) ? brand.colour : '#6d28d9'
  return luminance(c) > 0.6 ? '#6d28d9' : c
}
const ICONS: Record<string, string> = { instagram: 'instagram', youtube: 'youtube', whatsapp: 'whatsapp', x: 'x', twitter: 'x' }
const ORDER = ['instagram', 'youtube', 'whatsapp', 'x', 'twitter']
function waDigits(phone: unknown): string {
  return typeof phone === 'string' ? phone.replace(/\D/g, '') : ''
}
function socials(brand: Brand): { platform: string; url: string }[] {
  const listed = ((brand.social as { platform: string; url: string }[] | undefined) ?? []).filter((s) => /^https?:\/\//i.test(s.url))
  const digits = waDigits(brand.supportPhone)
  const all = digits.length >= 8 && !listed.some((s) => s.platform === 'whatsapp') ? [...listed, { platform: 'whatsapp', url: `https://wa.me/${digits}` }] : listed
  const rank = (p: string) => (ORDER.indexOf(p) === -1 ? ORDER.length : ORDER.indexOf(p))
  return [...all].sort((a, b) => rank(a.platform) - rank(b.platform)).slice(0, 6)
}

type Tpl = {
  store: string
  address: string | null
  internal: boolean
  note: string
  subject: string
  text: string
  whatsapp: string
  heading: string | null
  bodies: string[]
  variants: Record<string, number>
}
type Shell = {
  prefix: string
  suffix: string
  header: Record<string, string>
  help: Record<string, string>
  footer: Record<string, string>
  socialRow: string
  socialImg: string
  socialSpan: string
}

function assemble(t: Tpl, sh: Shell, name: string, brand: Brand, now: number) {
  const storeName = name || t.store
  const shop = typeof brand.shopUrl === 'string' && brand.shopUrl ? brand.shopUrl : null
  const phone = typeof brand.supportPhone === 'string' && brand.supportPhone ? brand.supportPhone : null
  const digits = waDigits(phone)
  const wa = digits.length >= 8
  const raw: Record<string, string> = { STORE: storeName }
  for (const [k, days, long] of DATES) raw[k] = dateLabel(now, days, long)
  const html: Record<string, string> = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, esc(v)]))
  const subject = fill(t.subject, raw)
  const heading = t.heading === null ? null : fill(t.heading, raw)
  const body = fill(t.bodies[t.variants[`${shop ? 1 : 0}${wa ? 1 : 0}`] as number] as string, {
    ...html,
    ACCENT: accent(brand),
    SHOP: esc(shop ?? ''),
    PHONE: esc(phone ?? ''),
    WADIGITS: digits,
    TITLESTYLE: heading !== null && heading.length > 34 ? SMALL : BIG,
  })
  const logo = typeof brand.logoUrl === 'string' && brand.logoUrl ? brand.logoUrl : null
  const width = Math.min(Math.max((brand.logoWidth as number | null | undefined) ?? 150, 60), 220)
  const header = fill(sh.header[`l${logo ? 1 : 0}s${shop ? 1 : 0}m${t.internal ? 0 : 1}`] as string, {
    STORE: html.STORE as string,
    LOGO: esc(logo ?? ''),
    WIDTH: String(width),
    SHOP: esc(shop ?? ''),
  })
  const help = t.internal ? '' : fill(sh.help[phone ? (wa ? 'p2' : 'p1') : 'p0'] as string, { PHONE: esc(phone ?? ''), WADIGITS: digits })
  const items = (t.internal ? [] : socials(brand)).map((s) => {
    const icon = ICONS[s.platform]
    return icon && shop
      ? fill(sh.socialImg, { URL: esc(s.url), SRC: esc(`${shop.replace(/\/$/, '')}/email/${icon}.png`), ALT: esc(s.platform) })
      : fill(sh.socialSpan, { URL: esc(s.url), LETTERS: esc(s.platform.slice(0, 2).toUpperCase()) })
  })
  const row = items.length ? fill(sh.socialRow, { ITEMS: items.join('') }) : ''
  const addr = (typeof brand.address === 'string' ? brand.address : null) ?? t.address
  const footer = fill(sh.footer[addr ? 'a1' : 'a0'] as string, { NOTE: esc(fill(t.note, raw)), ADDR: esc(addr ?? ''), SOCIALROW: row })
  return {
    subject,
    html: sh.prefix.split('__KPREVIEW__').join(previewHtml(subject)) + header + body + help + footer + sh.suffix,
    text: fill(t.text, raw),
    whatsapp: fill(t.whatsapp, raw),
  }
}

// ---- building ----
async function frag(component: unknown, props: Record<string, unknown>): Promise<string> {
  let s: string = await render(createElement(component as never, props as never))
  s = s.replace(/^<!DOCTYPE[^>]*>/, '')
  if (s.startsWith('<!--$-->') && s.endsWith('<!--/$-->')) s = s.slice(8, -9)
  return s
}
function once(hay: string, needle: string, what: string): number {
  const at = hay.indexOf(needle)
  if (at < 0 || hay.indexOf(needle, at + 1) >= 0) throw new Error(`${what}: expected exactly one`)
  return at
}
const swap = (s: string, from: string, to: string) => s.split(from).join(to)

async function buildShell(): Promise<Omit<Shell, 'prefix' | 'suffix'>> {
  const header: Record<string, string> = {}
  for (const l of [0, 1])
    for (const s of [0, 1])
      for (const m of [0, 1]) {
        const brand = { logoUrl: l ? LOGO : null, logoWidth: WIDTH, shopUrl: s ? SHOP : null }
        let h = await frag(EmailHeader, { storeName: STORE, brand, menu: m === 1, labels })
        if (l) {
          once(h, `width="${WIDTH}"`, 'header width')
          h = swap(h, `width="${WIDTH}"`, 'width="__KWIDTH__"')
        }
        header[`l${l}s${s}m${m}`] = swap(swap(h, LOGO, '__KLOGO__'), SHOP, '__KSHOP__')
      }
  const help = {
    p0: await frag(HelpBox, { brand: {}, labels }),
    p1: swap(await frag(HelpBox, { brand: { supportPhone: PHONE_SHORT }, labels }), PHONE_SHORT, '__KPHONE__'),
    p2: swap(swap(await frag(HelpBox, { brand: { supportPhone: PHONE_WA }, labels }), PHONE_WA, '__KPHONE__'), WA_DIGITS, '__KWADIGITS__'),
  }
  // The social row sits first in the footer: find it by rendering with and without one icon.
  const withRow = async (address: string | undefined, social: { platform: string; url: string }[]) =>
    frag(EmailFooter, { brand: { shopUrl: SHOP, social, ...(address ? { address } : {}) }, footerNote: '__KNOTE__', labels })
  const split = (bare: string, full: string) => {
    let cp = 0
    while (cp < bare.length && bare[cp] === full[cp]) cp++
    while (cp > 0 && full[cp - 1] !== '>') cp--
    const row = full.slice(cp, cp + (full.length - bare.length))
    if (bare.slice(0, cp) + row + bare.slice(cp) !== full) throw new Error('footer: social row not found')
    return { tpl: `${bare.slice(0, cp)}__KSOCIALROW__${bare.slice(cp)}`, row }
  }
  const URL1 = 'https://__KURL__'
  const footer: Record<string, string> = {}
  let rowImg = ''
  for (const [k, addr] of [['a0', undefined], ['a1', '__KADDR__']] as const) {
    const s = split(await withRow(addr, []), await withRow(addr, [{ platform: 'instagram', url: URL1 }]))
    footer[k] = s.tpl
    rowImg = s.row
  }
  const rowSpan = split(await withRow(undefined, []), await withRow(undefined, [{ platform: 'pinterest', url: URL1 }])).row
  const cut = (row: string) => {
    const a = row.indexOf('<td')
    const b = row.lastIndexOf('</td>') + 5
    if (a < 0 || b < 5) throw new Error('social row: no column')
    return { pre: row.slice(0, a), item: row.slice(a, b), post: row.slice(b) }
  }
  const ci = cut(rowImg)
  const cs = cut(rowSpan)
  if (ci.pre !== cs.pre || ci.post !== cs.post) throw new Error('social row: two shapes')
  once(ci.item, 'alt="instagram"', 'social alt')
  once(cs.item, '>PI</span>', 'social letters')
  return {
    header,
    help,
    footer,
    socialRow: `${ci.pre}__KITEMS__${ci.post}`,
    socialImg: swap(swap(swap(ci.item, `${SHOP}/email/instagram.png`, '__KSRC__'), URL1, '__KURL__'), 'alt="instagram"', 'alt="__KALT__"'),
    socialSpan: swap(swap(cs.item, URL1, '__KURL__'), '>PI</span>', '>__KLETTERS__</span>'),
  }
}

const now = Date.now()
const dataFor = (id: string, name: string, brand: Brand, tokens: boolean): Data => {
  const base = sampleTemplateDataFor(id, new Date(now)) as Data
  const d = { ...base, ...(name ? { storeName: name } : {}), brand, design: undefined }
  return tokens ? withDateTokens(d) : d
}

async function buildTemplate(id: string) {
  const internal = INTERNAL.has(id)
  const bodies: string[] = []
  const variants: Record<string, number> = {}
  let prefix = ''
  let suffix = ''
  let words: { subject: string; text: string; whatsapp: string; note: string } | null = null
  let heading: string | null = null
  for (const s of [0, 1])
    for (const w of [0, 1]) {
      const brand = { colour: ACCENT, logoUrl: LOGO, logoWidth: WIDTH, shopUrl: s ? SHOP : null, supportPhone: w ? PHONE_WA : null, address: null, social: [] }
      const d = dataFor(id, STORE, brand, true)
      const r = await renderEmail(id, d)
      const at = once(r.html, MARK, 'preview line') + MARK.length
      const padAt = r.html.indexOf('<div>', at)
      const end = r.html.indexOf('</div>', padAt) + 6
      if (r.html.slice(at, end) !== previewHtml(r.subject)) throw new Error('preview line is not the subject')
      const html = `${r.html.slice(0, at)}__KPREVIEW__${r.html.slice(end)}`
      const header = await frag(EmailHeader, { storeName: d.storeName, brand, menu: !internal, labels })
      const help = internal ? '' : await frag(HelpBox, { brand, labels })
      const note = footerReason(id, d)
      const footer = await frag(EmailFooter, { brand, storeAddress: d.storeAddress, footerNote: note, internal, labels })
      const h = once(html, header, 'header')
      const f = once(html, footer, 'footer')
      const hb = f - help.length
      if (html.slice(hb, f) !== help) throw new Error('help box is not right before the footer')
      prefix = html.slice(0, h)
      suffix = html.slice(f + footer.length)
      let body = html.slice(h + header.length, hb)
      body = swap(swap(swap(swap(body, ACCENT, '__KACCENT__'), SHOP, '__KSHOP__'), PHONE_WA, '__KPHONE__'), WA_DIGITS, '__KWADIGITS__')
      const t = body.indexOf('class="k-title"')
      if (t >= 0) {
        const open = body.lastIndexOf('<', t)
        const close = body.indexOf('>', t)
        const endP = body.indexOf('</p>', close)
        const text = unesc(body.slice(close + 1, endP))
        if (text.includes('__K')) {
          const tag = body.slice(open, close + 1)
          const style = tag.includes(BIG) ? BIG : SMALL
          if (!tag.includes(style)) throw new Error('title size not found')
          body = body.slice(0, open) + swap(tag, style, '__KTITLESTYLE__') + body.slice(close + 1)
          heading = text
        }
      }
      const words2 = { subject: r.subject, text: r.text, whatsapp: renderWhatsapp(id, d).text, note }
      if (words && JSON.stringify(words) !== JSON.stringify(words2)) throw new Error('words change with the store look')
      words = words2
      const k = `${s}${w}`
      const seen = bodies.indexOf(body)
      variants[k] = seen >= 0 ? seen : bodies.push(body) - 1
    }
  const base = sampleTemplateDataFor(id, new Date(now)) as Data
  const tpl: Tpl = {
    store: base.storeName,
    address: base.storeAddress ?? null,
    internal,
    ...(words as NonNullable<typeof words>),
    heading,
    bodies,
    variants,
  }
  return { tpl, prefix, suffix }
}

// ---- verify the date labels for a year and more ----
const fmt = (long: boolean) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: long ? 'long' : 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })
for (let i = 0; i < 800; i++) {
  for (const long of [false, true]) {
    const at = now - 30 * DAY + i * 0.37 * DAY
    if (fmt(long).format(new Date(at)) !== dateLabel(at, 0, long)) throw new Error(`date label differs at ${new Date(at).toISOString()}`)
  }
}

const shellParts = await buildShell()
const templates: Record<string, Tpl | { unsupported: string }> = {}
let prefix: string | null = null
let suffix: string | null = null
const AWKWARD = `A & B <x> "q" 'y'`
const NAMES = ['', 'Waimers', AWKWARD, 'Long '.repeat(40), 'Zoë 店 🛍️']
const BRANDS: Brand[] = [
  {},
  {
    logoUrl: 'https://cdn.example.test/l.png?a=1&b="2"',
    logoDarkUrl: null,
    logoWidth: 300,
    colour: '#123456',
    onColour: '#ffffff',
    shopUrl: 'https://shop.example.test',
    supportEmail: 'help@shop.example.test',
    supportPhone: '+91 98765 43210',
    address: `12 <MG> Road & "Co"`,
    social: [
      { platform: 'x', url: 'https://x.com/a' },
      { platform: 'pinterest', url: 'https://p.test/a?b=1&c=2' },
      { platform: 'instagram', url: 'HTTPS://insta.test/' },
      { platform: 'youtube', url: 'ftp://bad' },
      { platform: 'tiktok', url: 'http://t.test' },
      { platform: 'twitter', url: 'https://tw.test' },
      { platform: 'facebook', url: 'https://fb.test' },
      { platform: 'linkedin', url: 'https://li.test' },
    ],
  },
  { logoUrl: null, logoWidth: 40, colour: '#f0f0f0', shopUrl: null, supportPhone: '12345', address: null, social: [{ platform: 'whatsapp', url: 'https://wa.me/1' }] },
  { logoUrl: 'https://l.test/x.png', logoWidth: 100, colour: '#9fbfdf', shopUrl: 'https://s.test', supportPhone: null, address: '', social: [{ platform: 'über', url: 'https://u.test' }] },
  { colour: 'red', supportPhone: '98765-43210', shopUrl: null, social: [{ platform: 'instagram', url: 'https://i.test' }] },
]
for (const id of IDS) {
  if (REPORTS.has(id)) {
    templates[id] = { unsupported: 'team report: its own layout' }
    continue
  }
  try {
    const b = await buildTemplate(id)
    if (prefix === null) prefix = b.prefix
    if (suffix === null) suffix = b.suffix
    if (b.prefix !== prefix || b.suffix !== suffix) throw new Error('shell differs from the other messages')
    const shell: Shell = { ...shellParts, prefix, suffix }
    for (const brand of BRANDS)
      for (const name of NAMES) {
        const real = await renderEmail(id, dataFor(id, name, brand, false))
        const realWa = renderWhatsapp(id, dataFor(id, name, brand, false)).text
        const got = assemble(b.tpl, shell, name, brand, now)
        for (const k of ['subject', 'html', 'text'] as const) {
          if (real[k] !== got[k]) throw new Error(`${k} differs for ${JSON.stringify(name)} / ${JSON.stringify(brand).slice(0, 60)}`)
        }
        if (realWa !== got.whatsapp) throw new Error('whatsapp differs')
      }
    templates[id] = b.tpl
  } catch (err) {
    templates[id] = { unsupported: err instanceof Error ? err.message : String(err) }
  }
}
const left = (s: string) => [...s.matchAll(/__K([A-Z0-9]+)__/g)].map((m) => m[1])
const KNOWN = new Set(['PREVIEW', 'STORE', 'ACCENT', 'SHOP', 'PHONE', 'WADIGITS', 'TITLESTYLE', 'LOGO', 'WIDTH', 'NOTE', 'ADDR', 'SOCIALROW', 'ITEMS', 'URL', 'SRC', 'ALT', 'LETTERS', ...DATES.map((d) => d[0])])
const all = JSON.stringify({ shellParts, prefix, suffix, templates })
for (const k of left(all)) if (!KNOWN.has(k as string)) throw new Error(`unknown placeholder __K${k}__`)

const dir = join(import.meta.dir, '../src/procs/emails')
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, 'preview_shell.json'), `${JSON.stringify({ ...shellParts, prefix, suffix })}\n`)
writeFileSync(join(dir, 'preview_templates.json'), `${JSON.stringify(templates)}\n`)
// PREVIEW_FIXTURE=<file>: also write real renders for the Rust test `email_preview::tests::
// matches_ts_renders` (run it with the same variable set).
if (process.env.PREVIEW_FIXTURE) {
  const cases: unknown[] = []
  for (const id of IDS) {
    if ('unsupported' in (templates[id] ?? { unsupported: '' })) continue
    for (const brand of BRANDS)
      for (const name of NAMES) {
        const at = Date.now()
        const real = await renderEmail(id, dataFor(id, name, brand, false))
        const whatsapp = renderWhatsapp(id, dataFor(id, name, brand, false)).text
        cases.push({ id, name, brand, now: at, subject: real.subject, html: real.html, text: real.text, whatsapp })
      }
  }
  writeFileSync(process.env.PREVIEW_FIXTURE, JSON.stringify(cases))
  console.log(`fixture: ${cases.length} renders`)
}
const bad = Object.entries(templates).filter(([, t]) => 'unsupported' in t)
console.log(`wrote ${IDS.length - bad.length}/${IDS.length} messages`)
for (const [id, t] of bad) console.log(`  unsupported ${id}: ${(t as { unsupported: string }).unsupported}`)
