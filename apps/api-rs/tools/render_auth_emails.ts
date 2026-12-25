/**
 * Writes the sign-in code email that api-rs sends (`src/ba/emails/login_code.json`), rendered by
 * the same `renderEmail('login_code', …)` the platform account uses (deliverPlatformLoginCode),
 * with placeholders for the code and the sender name. Rust fills them in (the name HTML-escaped in
 * the HTML part). The script proves the fill-in gives the same bytes as a real render, for an
 * awkward name and a very long one, before it writes anything.
 *
 * The hidden preview line is the one part that is not a plain fill-in: react-email cuts it to 150
 * UTF-16 units and pads it to that length with invisible characters (`@react-email/preview`).
 * The template keeps it as `__KPREVIEW__` and `preview` (the raw words); Rust redoes the cut and
 * the padding the same way.
 *
 *   bun --no-env-file apps/api-rs/tools/render_auth_emails.ts
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderEmail } from '../../../packages/notifications/src/templates/index.ts'

const CODE = '__KCODE__'
const NAME = '__KSTORE__'
const data = (storeName: string, code: string) => ({
  storeName,
  customerName: '',
  totalLabel: '',
  lines: [],
  paymentMethodLabel: '',
  code,
})
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const unescapeHtml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
const PAD = '\xA0\u200C\u200B\u200D\u200E\u200F\uFEFF'
const MARK = 'data-skip-in-text="true">'
type Template = { subject: string; html: string; text: string; preview: string }
const sub = (s: string, name: string, code: string) => s.split(NAME).join(name).split(CODE).join(code)
const previewHtml = (raw: string) => {
  const text = raw.substring(0, 150)
  return escapeHtml(text) + (text.length >= 150 ? '' : `<div>${PAD.repeat(150 - text.length)}</div>`)
}
const fill = (t: Template, name: string, code: string) => ({
  subject: sub(t.subject, name, code),
  html: t.html
    .split('__KPREVIEW__')
    .map((part) => part.split(NAME).join(escapeHtml(name)).split(CODE).join(code))
    .join(previewHtml(sub(t.preview, name, code))),
  text: sub(t.text, name, code),
})

const rendered = await renderEmail('login_code', data(NAME, CODE))
const at = rendered.html.indexOf(MARK)
if (at < 0 || rendered.html.indexOf(MARK, at + 1) >= 0) throw new Error('expected one preview line')
const start = at + MARK.length
const padAt = rendered.html.indexOf('<div>', start)
const end = rendered.html.indexOf('</div>', padAt) + '</div>'.length
const preview = unescapeHtml(rendered.html.slice(start, padAt))
if (rendered.html.slice(start, end) !== previewHtml(preview)) throw new Error('preview line is not the expected shape')
const t: Template = {
  subject: rendered.subject,
  html: rendered.html.slice(0, start) + '__KPREVIEW__' + rendered.html.slice(end),
  text: rendered.text,
  preview,
}
for (const name of ['Koomerce', `A & B <x> "q" 'y'`, 'Long '.repeat(40)]) {
  const real = await renderEmail('login_code', data(name, '012345'))
  const got = fill(t, name, '012345')
  for (const k of ['subject', 'html', 'text'] as const) {
    if (real[k] !== got[k]) throw new Error(`login_code ${k} differs after fill-in for ${JSON.stringify(name)}`)
  }
}
const out = join(import.meta.dir, '../src/ba/emails/login_code.json')
writeFileSync(out, `${JSON.stringify(t)}\n`)
console.log(`wrote ${out}`)
