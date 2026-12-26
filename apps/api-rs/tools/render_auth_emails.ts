/**
 * Writes the emails api-rs sends for sign-in (`src/ba/emails/<id>.json`): `login_code` (the
 * sign-in code, `deliverPlatformLoginCode`), `staff_invite` (`deliverPlatformStaffInvite`) and the
 * member account emails (`email_change_code`, `email_changed`, `account_deletion_code`;
 * packages/core/src/member-account/email-change.ts),
 * rendered by the same `renderEmail(id, …)` the platform account uses, with placeholders for the
 * values. Rust fills them in (HTML-escaped in the HTML part). Before it writes anything the
 * script proves the fill-in gives the same bytes as a real render, for awkward and very long
 * values.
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

type Values = Record<string, string>
type Spec = {
  id: 'login_code' | 'staff_invite' | 'email_change_code' | 'email_changed' | 'account_deletion_code'
  /** value name → placeholder in the stored template */
  holders: Values
  data: (v: Values) => Parameters<typeof renderEmail>[1]
  samples: Values[]
  /** The card title when it holds values: its size depends on its length (`components.tsx`). */
  heading?: string
}
const base = { customerName: '', totalLabel: '', lines: [], paymentMethodLabel: '' }
const AWKWARD = `A & B <x> "q" 'y'`
const LONG = 'Long '.repeat(40)
const specs: Spec[] = [
  {
    id: 'login_code',
    holders: { store: '__KSTORE__', code: '__KCODE__' },
    data: (v) => ({ ...base, storeName: v.store!, code: v.code! }),
    samples: [
      { store: 'Koomerce', code: '012345' },
      { store: AWKWARD, code: '999999' },
      { store: LONG, code: '000001' },
    ],
  },
  {
    id: 'staff_invite',
    holders: { store: '__KSTORE__', url: '__KURL__', inviter: '__KINVITER__', role: '__KROLE__', platform: '__KPLATFORM__' },
    heading: 'Join __KSTORE__ on __KPLATFORM__',
    data: (v) => ({
      ...base,
      storeName: v.store!,
      actionUrl: v.url!,
      staffInvite: { inviterEmail: v.inviter!, roleLabel: v.role!, platformName: v.platform! },
    }),
    samples: [
      { store: 'Waimers', url: 'http://localhost:3200/accept-invitation/AbC123xyz', inviter: 'owner@example.test', role: 'Staff', platform: 'Koomerce' },
      { store: AWKWARD, url: 'https://admin.example.test/accept-invitation/Q9w8E7r6T5y4U3i2O1p0AsDfGhJkLzXc', inviter: "o'neil+x@example.test", role: `Ops & "Pack" <1>`, platform: AWKWARD },
      { store: LONG, url: `https://admin.example.test/accept-invitation/${'z'.repeat(32)}`, inviter: `${'a'.repeat(60)}@example.test`, role: LONG, platform: LONG },
    ],
  },
  ...(['email_change_code', 'account_deletion_code'] as const).map((id) => ({
    id,
    holders: { store: '__KSTORE__', code: '__KCODE__' },
    data: (v: Values) => ({ ...base, storeName: v.store!, code: v.code! }),
    samples: [
      { store: 'Koomerce', code: '012345' },
      { store: AWKWARD, code: '999999' },
      { store: LONG, code: '000001' },
    ],
  })),
  {
    id: 'email_changed',
    holders: { store: '__KSTORE__', newEmail: '__KNEW__' },
    data: (v) => ({ ...base, storeName: v.store!, emailChange: { newEmail: v.newEmail! } }),
    samples: [
      { store: 'Koomerce', newEmail: 'a\u2022\u2022\u2022@example.test' },
      { store: AWKWARD, newEmail: "o\u2022\u2022\u2022@o'neil.example.test" },
      { store: LONG, newEmail: `z\u2022\u2022\u2022@${'y'.repeat(60)}.test` },
    ],
  },
]

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const unescapeHtml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
const PAD = '\xA0\u200C\u200B\u200D\u200E\u200F\uFEFF'
const MARK = 'data-skip-in-text="true">'
type Template = { subject: string; html: string; text: string; preview: string; heading?: string }
/** `fontSize: heading.length > 34 ? '34px' : '40px'` and its line height. */
const BIG = 'font-size:40px;line-height:46px'
const SMALL = 'font-size:34px;line-height:40px'
const titleStyle = (heading: string) => (heading.length > 34 ? SMALL : BIG)
const sub = (s: string, holders: Values, v: Values, esc: (x: string) => string = (x) => x) =>
  Object.entries(holders).reduce((acc, [k, h]) => acc.split(h).join(esc(v[k]!)), s)
const previewHtml = (raw: string) => {
  const text = raw.substring(0, 150)
  return escapeHtml(text) + (text.length >= 150 ? '' : `<div>${PAD.repeat(150 - text.length)}</div>`)
}
const fill = (t: Template, holders: Values, v: Values) => ({
  subject: sub(t.subject, holders, v),
  html: (t.heading ? t.html.split('__KTITLESTYLE__').join(titleStyle(sub(t.heading, holders, v))) : t.html)
    .split('__KPREVIEW__')
    .map((part) => sub(part, holders, v, escapeHtml))
    .join(previewHtml(sub(t.preview, holders, v))),
  text: sub(t.text, holders, v),
})

for (const spec of specs) {
  const rendered = await renderEmail(spec.id, spec.data(spec.holders))
  const at = rendered.html.indexOf(MARK)
  if (at < 0 || rendered.html.indexOf(MARK, at + 1) >= 0) throw new Error(`${spec.id}: expected one preview line`)
  const start = at + MARK.length
  const padAt = rendered.html.indexOf('<div>', start)
  const end = rendered.html.indexOf('</div>', padAt) + '</div>'.length
  const preview = unescapeHtml(rendered.html.slice(start, padAt))
  if (rendered.html.slice(start, end) !== previewHtml(preview)) throw new Error(`${spec.id}: preview line is not the expected shape`)
  const t: Template = {
    subject: rendered.subject,
    html: rendered.html.slice(0, start) + '__KPREVIEW__' + rendered.html.slice(end),
    text: rendered.text,
    preview,
  }
  if (spec.heading) {
    if (titleStyle(spec.heading) !== BIG || t.html.split(BIG).length !== 2) throw new Error(`${spec.id}: expected one big title`)
    t.html = t.html.replace(BIG, '__KTITLESTYLE__')
    t.heading = spec.heading
  }
  for (const v of spec.samples) {
    const real = await renderEmail(spec.id, spec.data(v))
    const got = fill(t, spec.holders, v)
    for (const k of ['subject', 'html', 'text'] as const) {
      if (real[k] !== got[k]) throw new Error(`${spec.id} ${k} differs after fill-in for ${JSON.stringify(v)}`)
    }
  }
  const out = join(import.meta.dir, `../src/ba/emails/${spec.id}.json`)
  writeFileSync(out, `${JSON.stringify(t)}\n`)
  console.log(`wrote ${out}`)
}
