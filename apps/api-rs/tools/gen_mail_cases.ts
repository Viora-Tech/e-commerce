/**
 * Exact-bytes cases for the Rust email renderer (`src/mail`): every template over several
 * fixture messages, rendered by the real TS `renderEmail` / `renderWhatsapp`
 * (packages/notifications, React Email on React 19). The Rust test `mail::cases` renders the
 * same data and compares subject, plain text, HTML and WhatsApp text byte for byte.
 *
 * Variants per template: the sample message; a full store look (logo, colour, socials, phone,
 * address) with a hand-typed subject and note; awkward text (quotes, &, <, long words, emoji) with
 * a light colour and no shop address; missing parts (no items, links, route, parcels); and a
 * saved design (Edit design) with every free block over the template's default layout.
 *
 *   EMAIL_TS_ROOT=E:/Viora-Tech/e-commerce/wt-spa bun --no-env-file apps/api-rs/tools/gen_mail_cases.ts
 *
 * `EMAIL_TS_ROOT` is a checkout with node_modules installed (same notifications sources). The
 * JSON goes to `src/mail/cases/<template>.json`. Dates in the samples are today's; they are part
 * of the stored data, so the cases stay valid.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = (process.env.EMAIL_TS_ROOT ?? join(import.meta.dir, '../../..')).replaceAll('\\', '/')
const N = `${ROOT}/packages/notifications`
const imp = (p: string) => import(`${N}/src/${p}`)
const { renderEmail, renderWhatsapp, TEMPLATE_IDS } = await imp('templates/index.ts')
const { sampleTemplateDataFor } = await imp('samples-dated.ts')
const { sampleTemplateDataByTemplate } = await imp('samples.ts')
const { defaultEmailDesign } = await imp('design/default-design.ts')
const { designableTemplate } = await imp('templates/internal.ts')

type Data = Record<string, unknown>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

const FULL_BRAND = {
  logoUrl: 'https://cdn.example.com/logo.png',
  logoWidth: 180,
  colour: '#0f766e',
  onColour: '#ffffff',
  shopUrl: 'https://www.example-shop.in',
  supportEmail: 'help@example-shop.in',
  supportPhone: '+91 98765 43210',
  address: '12 MG Road, Pune 411001',
  social: [
    { platform: 'youtube', url: 'https://youtube.com/@shop' },
    { platform: 'instagram', url: 'https://instagram.com/shop' },
    { platform: 'facebook', url: 'https://facebook.com/shop' },
    { platform: 'x', url: 'https://x.com/shop' },
    { platform: 'tiktok', url: 'ftp://bad.example' },
  ],
}

const AWKWARD_BRAND = { colour: '#fde68a', shopUrl: '', logoWidth: 20, supportPhone: '12' }

function full(d: Data): Data {
  return {
    ...d,
    brand: FULL_BRAND,
    storeAddress: 'Unit 4, Okhla Phase 2, New Delhi',
    custom: { subject: '  A note about your order  ', message: '  Thanks for waiting!\n\nWe packed it twice.\n' },
  }
}

const WEIRD = `Tom & "Jerry's" <Shop> — ünïcödé 🎮 ${'x'.repeat(60)}`

function awkward(d: Data): Data {
  const out = clone(d)
  out.storeName = WEIRD
  out.brand = AWKWARD_BRAND
  if (typeof out.customerName === 'string') out.customerName = 'Ananya "Annie" & co'
  if (Array.isArray(out.lines))
    out.lines = (out.lines as Data[]).map((l, i) => ({
      ...l,
      title: i === 0 ? `<b>${String(l.title)}</b> & more ${'word'.repeat(20)}` : l.title,
      note: i === 0 ? '  Colour:\n  Black  ' : l.note,
    }))
  out.custom = { message: 'One line\nTwo line' }
  return out
}

function missing(d: Data): Data {
  const out = clone(d)
  out.lines = []
  for (const k of ['route', 'parcels', 'links', 'shipTo', 'orderUrl', 'trackingUrl', 'actionUrl', 'shipping', 'discount', 'products', 'placedLabel'])
    delete out[k]
  out.brand = undefined
  return out
}

function designed(template: string, d: Data): Data {
  const base = defaultEmailDesign(template)
  const blocks = [...base.blocks]
  blocks.splice(1, 0, { id: 'h1', type: 'heading', text: 'Hi {{ customer_name }} from {{store_name}}', size: 'small' })
  blocks.splice(3, 0,
    { id: 't1', type: 'text', text: 'Order {{order_number}} · {{order_total}}\n\nSecond   para {{unknown}}\nline', align: 'left', muted: false },
    { id: 't2', type: 'text', text: 'Muted words', align: 'center', muted: true },
    { id: 'i1', type: 'image', src: '/media/banner.png', alt: 'Banner {{store_name}}', href: '{{shop_url}}/sale', width: 63.6 },
    { id: 'b1', type: 'button', label: 'See {{courier}}', url: '{{tracking_url}}' },
    { id: 'b2', type: 'button', label: 'Shop now', url: 'https://www.example-shop.in/new' },
    { id: 'd1', type: 'divider', label: '' },
    { id: 'd2', type: 'divider', label: 'More' },
    { id: 's1', type: 'spacer', size: 'large' },
    { id: 'so', type: 'social' },
    { id: 'bad', type: 'image', src: 'javascript:x', alt: '' },
  )
  const intro = blocks.find((b: Data) => b.type === 'intro')
  if (intro) Object.assign(intro, { heading: 'Your {{store_name}} order', lead: '' })
  return { ...full(d), custom: undefined, design: { ...base, blocks, subject: 'Update on {{ order_number }}' } }
}

const outDir = join(import.meta.dir, '../src/mail/cases')
mkdirSync(outDir, { recursive: true })
let n = 0
for (const template of TEMPLATE_IDS as string[]) {
  const sample = clone(sampleTemplateDataFor(template)) as Data
  const variants: [string, Data][] = [
    ['sample', sample],
    ['full', full(sample)],
    ['awkward', awkward(sample)],
    ['missing', missing(sample)],
  ]
  if (designableTemplate(template)) variants.push(['design', designed(template, sample)])
  if (sample.report) {
    const r = clone(sample.report) as Data
    r.todosFirst = !r.todosFirst
    r.change = null
    r.history = (r.history as unknown[]).slice(0, 1)
    r.bars = (r.bars as Data[]).map((b) => ({ ...b, best: false }))
    r.barNote = null
    r.sources = []
    r.todos = []
    r.stats = (r.stats as Data[]).slice(0, 4).map((x, i) => (i % 2 ? { ...x, change: null } : x))
    r.sellers = (r.sellers as Data[]).map((x) => ({ ...x, imageUrl: null, detail: '' }))
    variants.push(['report_alt', { ...sample, report: r, brand: { ...FULL_BRAND, logoDarkUrl: 'https://cdn.example.com/dark.png', logoWidth: 400 } }])
    const r2 = clone(sample.report) as Data
    r2.stats = [...(r2.stats as Data[]), ...(r2.stats as Data[])].slice(0, 6)
    r2.sources = [{ label: 'Google', percent: 0 }, { label: 'Direct', percent: 33.5 }]
    r2.bars = (r2.bars as Data[]).map((b, i) => ({ ...b, value: i * 3.3, best: i === 1 }))
    variants.push(['report_more', { ...sample, report: r2, brand: { logoUrl: '', logoWidth: 50 } }])
  }
  const cases = []
  for (const [name, data] of variants) {
    const r = await renderEmail(template, data)
    cases.push({ name, data: clone(data), subject: r.subject, text: r.text, html: r.html, whatsapp: renderWhatsapp(template, data) })
    n++
  }
  writeFileSync(join(outDir, `${template}.json`), JSON.stringify({ template, cases }))
}
// The fixed samples (`sampleTemplateDataByTemplate`) Rust reads (`mail::samples`), plus the dated
// samples and default designs for one fixed day, which the Rust test checks against.
const at = Date.UTC(2026, 11, 29, 20, 30)
const dated: Record<string, unknown> = {}
const defaults: Record<string, unknown> = {}
for (const template of TEMPLATE_IDS as string[]) {
  dated[template] = sampleTemplateDataFor(template, new Date(at))
  if (designableTemplate(template)) defaults[template] = defaultEmailDesign(template)
}
writeFileSync(join(import.meta.dir, '../src/mail/samples.json'), JSON.stringify(sampleTemplateDataByTemplate))
writeFileSync(join(outDir, '_samples.json'), JSON.stringify({ at, dated, defaults }))
console.log(`wrote ${n} cases to ${outDir}`)
