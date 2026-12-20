/** SOURCE OF TRUTH: ContractDraftSchema, ContractSignSchema, CONTRACT_TEMPLATES, fillContractText, contractBlocks, signaturePath
 * WHAT:  The pure half of company contracts: what a contract holds, the example templates, filling
 *        in the blanks, splitting the text into headings and paragraphs, and the drawn signature.
 * WHY:   The admin, the public signing page and the PDF show the same text from the same rules.
 *        No database, so client components may use it through `@commerce/core/contracts`.
 */
import { formatInZone } from '@commerce/dates'
import { z } from 'zod'
import { PAYMENT_TERMS, type PaymentTerms, PaymentTermsSchema } from '../order/payment-terms'

export const CONTRACT_STATUSES = ['draft', 'sent', 'viewed', 'signed'] as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]

/** Payment terms a contract can agree: every one but "on a date", which belongs to one order. */
export const CONTRACT_PAYMENT_TERMS = PAYMENT_TERMS.filter(
  (t): t is Exclude<PaymentTerms, 'fixed'> => t !== 'fixed',
)

export const CONTRACT_TEXT_MAX = 50_000
export const CONTRACT_CHANGE_MAX = 2_000
export const CONTRACT_LINK_DAYS = 14

const Day = z.iso.date()

export const ContractDraftSchema = z
  .object({
    companyId: z.uuid(),
    name: z.string().trim().min(1, 'Give the contract a name').max(120),
    templateKey: z.string().trim().max(40).nullish(),
    body: z.string().trim().max(CONTRACT_TEXT_MAX),
    catalogId: z.uuid().nullish(),
    paymentTerms: PaymentTermsSchema.exclude(['fixed']),
    startsOn: Day,
    endsOn: Day.nullish(),
    draftOrderId: z.uuid().nullish(),
    signerCustomerId: z.uuid().nullish(),
    linkDays: z.number().int().min(1).max(90).default(CONTRACT_LINK_DAYS),
  })
  .refine((c) => !c.endsOn || c.endsOn >= c.startsOn, {
    path: ['endsOn'],
    message: 'The end date must be on or after the start date',
  })
export type ContractDraft = z.output<typeof ContractDraftSchema>
export type ContractDraftInput = z.input<typeof ContractDraftSchema>

/** The signature is drawn in a box this big; points are whole numbers inside it. */
export const SIGNATURE_WIDTH = 600
export const SIGNATURE_HEIGHT = 200
const STROKES_MAX = 60
const STROKE_POINTS_MAX = 500
const POINTS_MAX = 4_000
/** Less ink than this is a tap, not a signature. */
const INK_MIN = 80

const SignaturePoint = z.tuple([
  z.number().int().min(0).max(SIGNATURE_WIDTH),
  z.number().int().min(0).max(SIGNATURE_HEIGHT),
])
export type Signature = [number, number][][]

/** How far the pen travelled, in signature-box units. */
function inkLength(strokes: Signature): number {
  let total = 0
  for (const stroke of strokes) {
    for (let i = 1; i < stroke.length; i++) {
      const [x, y] = stroke[i] as [number, number]
      const [px, py] = stroke[i - 1] as [number, number]
      total += Math.hypot(x - px, y - py)
    }
  }
  return total
}

export const signatureDrawn = (strokes: Signature): boolean => inkLength(strokes) >= INK_MIN

/** A drawn signature as points only: no markup, no image bytes, so nothing in it can run. */
export const SignatureSchema = z
  .array(z.array(SignaturePoint).min(1).max(STROKE_POINTS_MAX))
  .min(1)
  .max(STROKES_MAX)
  .refine((s) => s.reduce((n, stroke) => n + stroke.length, 0) <= POINTS_MAX, {
    message: 'The signature is too detailed. Clear it and draw it again',
  })
  .refine(signatureDrawn, { message: 'Draw your signature in the box' })

export const ContractSignSchema = z.object({
  name: z.string().trim().min(2, 'Type your full name').max(120),
  signature: SignatureSchema,
  agreed: z.literal(true, { message: 'Tick the box to say you agree' }),
  /** The SHA-256 of the copy this page showed: a page left open cannot sign another version. */
  shown: z.string().regex(/^[0-9a-f]{64}$/),
})
export type ContractSignInput = z.input<typeof ContractSignSchema>

/** The strokes as one SVG path, written from numbers only. */
export function signaturePath(strokes: Signature): string {
  return strokes
    .map((stroke) =>
      stroke.length === 1
        ? `M${Number(stroke[0]?.[0])} ${Number(stroke[0]?.[1])}h0.1`
        : stroke.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${Number(x)} ${Number(y)}`).join(''),
    )
    .join('')
}

/** The text's blanks and what fills them. */
export const CONTRACT_BLANKS = ['company', 'store', 'payment', 'start', 'end'] as const

export type ContractFill = {
  company: string
  store: string
  paymentTerms: string
  startsOn: string
  endsOn?: string | null | undefined
}

/** "31 Dec 2027" for a calendar day, the same in every time zone. */
export const contractDay = (day: string): string =>
  formatInZone(
    `${day}T00:00:00Z`,
    { day: 'numeric', month: 'short', year: 'numeric' },
    { timeZone: 'UTC' },
  )

/** How payment terms read inside a contract's sentence: "paid within 30 days of its date". */
export function paymentInWords(terms: string): string {
  if (terms === 'receipt') return 'as soon as it is received'
  if (terms === 'fulfillment') return 'when the goods are sent'
  const days = /^net_(\d+)$/.exec(terms)?.[1]
  return days ? `within ${days} days of its date` : 'as agreed'
}

/** The text with its blanks filled in. An unknown blank stays as typed, so it is noticed. */
export function fillContractText(body: string, fill: ContractFill): string {
  const values: Record<string, string> = {
    company: fill.company,
    store: fill.store,
    payment: paymentInWords(fill.paymentTerms),
    start: contractDay(fill.startsOn),
    end: fill.endsOn ? contractDay(fill.endsOn) : 'a date both sides agree in writing',
  }
  return body.replace(/\{(\w{1,20})\}/g, (blank, name: string) =>
    Object.hasOwn(values, name) ? (values[name] as string) : blank,
  )
}

/** `key` is its place in the text, for lists on screen. */
export type ContractBlock = { key: string; kind: 'heading' | 'text'; text: string }

/** A short numbered line on its own ("2. Payment") is a heading; the rest is text. */
const HEADING = /^\d{1,2}\.\s+\S.{0,78}$/

/** The text as headings and paragraphs. Plain text in, plain text out: no markup is read. */
export function contractBlocks(text: string): ContractBlock[] {
  const blocks: ContractBlock[] = []
  let open = false
  const add = (kind: ContractBlock['kind'], line: string) =>
    blocks.push({ key: `${kind}-${blocks.length}`, kind, text: line })
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()
    if (line.trim() === '') {
      open = false
    } else if (HEADING.test(line.trim()) && !/[.;:,]$/.test(line.trim())) {
      add('heading', line.trim())
      open = false
    } else if (open) {
      const last = blocks.at(-1) as ContractBlock
      last.text += `\n${line}`
    } else {
      add('text', line)
      open = true
    }
  }
  return blocks
}

/** A starting text. Examples only: short and plain, for the merchant to replace with their own. */
export const CONTRACT_TEMPLATES = [
  {
    key: 'supply',
    name: 'Supply agreement',
    body: `1. Supply
{store} supplies products to {company} at the prices both sides have agreed.

2. Payment
Each invoice is paid {payment}.

3. End
This contract ends on {end}. Either side can end it with 30 days written notice.`,
  },
  {
    key: 'trial',
    name: 'Trial order terms',
    body: `1. Trial
{company} tries the products in the order from {store}, starting {start}.

2. Payment
The invoice is paid {payment}.

3. End
The trial ends on {end}. After that, both sides decide whether to go on.`,
  },
  { key: 'blank', name: 'Blank', body: '' },
] as const

/** True while the text is still one of the examples, word for word. */
export const isExampleText = (body: string): boolean =>
  CONTRACT_TEMPLATES.some((t) => t.body !== '' && t.body === body.replace(/\r\n?/g, '\n').trim())

/** One price in the frozen price list. */
export type ContractPrice = {
  variantId: string
  title: string
  variantTitle: string | null
  sku: string | null
  pricePaise: number
}

/**
 * Everything the company reads, frozen when the contract is sent. Its SHA-256 is kept beside it
 * (`contractHash`), and signing signs exactly this.
 */
export type ContractSnapshot = {
  v: 1
  name: string
  storeName: string
  companyName: string
  text: string
  paymentTerms: string
  startsOn: string
  endsOn: string | null
  priceList: { id: string; name: string; prices: ContractPrice[] } | null
  draftOrder: {
    id: string
    ref: string
    lines: {
      /** Its place on the order, from 1. */
      n: number
      title: string
      variantTitle: string | null
      quantity: number
      unitPricePaise: number
    }[]
    totalPaise: number
  } | null
  signerName: string | null
}
