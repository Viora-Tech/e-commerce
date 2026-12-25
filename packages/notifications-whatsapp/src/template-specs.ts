import {
  type ChannelTemplateSpec,
  renderWhatsapp,
  sampleTemplateDataByTemplate,
  type TemplateData,
  type TemplateId,
} from '@commerce/notifications'
import { CODE_TEMPLATES } from './code-templates'
import { templateParams } from './whatsapp'

/**
 * One-time code messages are AUTHENTICATION templates, whose wording Meta writes itself
 * ("{{1}} is your verification code"), so they are submitted by hand.
 */
const AUTHENTICATION = CODE_TEMPLATES

/** Offers sent only to customers who said yes to WhatsApp (Meta bills and reviews them as marketing). */
const MARKETING: ReadonlySet<TemplateId> = new Set(['year_recap'])

type Plain = Record<string, unknown>

const isPlain = (v: unknown): v is Plain =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date)

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Meta refuses a body that is mostly variables ("Parameters words ratio exceeds limit"). It does
 * not publish the limit; the usual guidance is 3 fixed words per variable plus 1, used here.
 */
export const MIN_FIXED_WORDS_PER_PARAM = 3

/** The fixed words of a body: what is left once each `{{n}}` is taken out. */
export const fixedWordCount = (body: string) =>
  body.replace(/\{\{\d+\}\}/g, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0

const meetsParamRatio = (body: string, params: number) =>
  fixedWordCount(body) >= MIN_FIXED_WORDS_PER_PARAM * params + 1

/** A closing line for a message whose own copy is too short; it goes first when one is set. */
const OWN_CLOSING: Partial<Record<TemplateId, string>> = {
  order_shipped:
    'Your parcel is on its way and you can follow it with the tracking link. Thank you for shopping with us.',
}

/** Plain lines that suit any message, shopper or staff, added in turn until the ratio is met. */
const CLOSINGS = [
  'Please keep this message for your records.',
  'We are sending this update to keep you informed.',
]

function withClosing(id: TemplateId, body: string, params: number): string {
  const lines = [OWN_CLOSING[id], ...CLOSINGS].filter((l): l is string => Boolean(l))
  let out = body
  for (const line of lines) {
    if (meetsParamRatio(out, params)) break
    out = `${out} ${line}`
  }
  return out
}

/**
 * Hand-written bodies, in the sender's `{{n}}` numbering, for messages whose WhatsApp copy reads
 * details the parameters do not carry (a report's dates, SEO numbers, the inviter's email, a plan
 * name, a purchase-order total, a discount, a parcel count). Built from the copy, those sample
 * values would be fixed words in every message, or leave a double space once taken out.
 */
const OWN_BODY: Partial<Record<TemplateId, string>> = {
  year_recap:
    'Hi {{1}}! Your year with {{2}} is ready: your orders, your top gear and a small thank-you gift inside. Open your recap: {{3}} (the link works till {{4}}). Reply STOP to stop offers.',
  welcome_coupon:
    'Hi {{1}}, welcome to {{2}}! Here is a thank-you for joining: use code {{3}} on your first order.',
  order_split:
    'Hi {{1}}, {{2}}: order #{{3}} ships in more than one parcel. The ready items go first; the rest follow when they are ready, at no extra cost. Details: {{4}}.',
  staff_weekly_report:
    'Update: {{1}} weekly report. Net sales for the last week: {{2}}. See the full report: {{3}}.',
  staff_monthly_report:
    'Update: {{1}} monthly report. Net sales for the last month: {{2}}. See the full report: {{3}}.',
  staff_seo_weekly:
    'Update: {{1}} weekly SEO for {{2}}. See your Google clicks, views and the pages that moved: {{3}}.',
  staff_chat_waiting:
    'Update: {{1}}: shoppers are waiting for a reply in your chat. Open the Inbox: {{2}}.',
  staff_invite: 'You are invited to help run {{1}}. Accept the invitation here: {{2}}.',
  plan_bill: 'Update: {{1}}: there is a payment to look at for your plan. Open it here: {{2}}.',
  purchase_order: 'Update: {{1}} has sent you a purchase order. See the details here: {{2}}.',
}

/** Private-use markers, so a short value ("6") never matches inside a placeholder already placed. */
const marker = (i: number) => `${String.fromCharCode(0xe100 + i)}`

/**
 * The sample data with every field the template's parameters do not read taken out (a sample
 * waybill, a due date, a courier name), so those words never end up fixed in the template body.
 * A field the copy cannot do without ("undefined" would print) stays.
 */
function paramFieldsOnly(id: TemplateId, data: TemplateData): TemplateData {
  const want = templateParams(id, data)
  const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]+/g) ?? [])
  const known = words(renderWhatsapp(id, data).text)
  let kept = structuredClone(data) as Plain
  const tryDrop = (path: readonly string[]) => {
    const next = structuredClone(kept)
    let parent: Plain = next
    for (const key of path.slice(0, -1)) {
      const child = parent[key]
      if (!isPlain(child)) return
      parent = child
    }
    delete parent[path[path.length - 1] as string]
    let text: string
    try {
      text = renderWhatsapp(id, next as TemplateData).text
    } catch {
      return
    }
    if (/undefined|NaN|\[object/.test(text)) return
    // Taking a field out may only shorten the copy, never switch it to other words.
    if ([...words(text)].some((w) => !known.has(w))) return
    if (!sameList(templateParams(id, next as TemplateData), want)) return
    kept = next
  }
  for (const key of Object.keys(kept)) {
    if (key === 'storeName') continue
    const value = kept[key]
    if (isPlain(value)) for (const sub of Object.keys(value)) tryDrop([key, sub])
    tryDrop([key])
  }
  return kept as TemplateData
}

/**
 * The body to submit for one message: its WhatsApp copy (the same words `renderWhatsapp` sends
 * as plain text) with each parameter `templateParams` fills swapped for its `{{n}}`. A parameter
 * the copy leaves out still gets a place (the greeting for the shopper's name, else a "Details"
 * line), the body never starts or ends on a placeholder, which Meta refuses, and a short body
 * gets a plain closing line so it has enough fixed words per variable.
 */
export function whatsappTemplateSpec(id: TemplateId, storeName: string): ChannelTemplateSpec {
  const sample = sampleTemplateDataByTemplate[id]
  const data = paramFieldsOnly(id, { ...sample, storeName: storeName || sample.storeName })
  const examples = templateParams(id, data).map((v) => v.replace(/\s+/g, ' ').trim() || '-')
  const own = OWN_BODY[id]
  if (own) {
    return {
      id,
      name: id,
      category: MARKETING.has(id) ? 'MARKETING' : 'UTILITY',
      body: withClosing(id, own, examples.length),
      examples,
    }
  }
  let body = renderWhatsapp(id, data).text
  const missing: number[] = []
  const byLength = examples
    .map((value, i) => ({ value, i }))
    .sort((a, b) => b.value.length - a.value.length)
  for (const { value, i } of byLength) {
    if (value !== '-' && body.includes(value)) body = body.replace(value, marker(i))
    else missing.push(i)
  }
  missing.sort((a, b) => a - b)
  const greet = missing.find((i) => examples[i] === data.customerName && data.customerName)
  const rest = missing.filter((i) => i !== greet)
  if (greet !== undefined) {
    // "Your basket…" reads "Hi {{1}}, your basket…"; a store name keeps its capital.
    const lower = !data.storeName || !body.startsWith(data.storeName)
    const lead = lower ? body.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : body
    body = `Hi ${marker(greet)}, ${lead}`
  }
  if (rest.length) body = `${body.replace(/\s+$/, '')} Details: ${rest.map(marker).join(', ')}.`
  body = examples.reduce((text, _v, i) => text.replace(marker(i), `{{${i + 1}}}`), body).trim()
  if (body.startsWith('{{')) body = `Update: ${body}`
  if (body.endsWith('}}')) body = `${body}.`
  body = withClosing(id, body, examples.length)
  return {
    id,
    name: id,
    category: AUTHENTICATION.has(id) ? 'AUTHENTICATION' : 'UTILITY',
    body,
    examples,
  }
}

/** One spec per message, in the order given. */
export function whatsappTemplateSpecs(
  ids: readonly TemplateId[],
  storeName: string,
): ChannelTemplateSpec[] {
  return ids.map((id) => whatsappTemplateSpec(id, storeName))
}
