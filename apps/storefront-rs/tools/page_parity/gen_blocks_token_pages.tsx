/**
 * Exact-HTML cases for the emailed-link pages on a Blocks theme (Rust `render/token_pages.rs`):
 * React's own pages, awaited with their data given, then `renderToString` (what the layout's
 * `<main>` holds):
 *
 *   /cod/<token>                  app/-s/[storeId]/cod/[token]/page.tsx
 *   /newsletter/confirm/<token>   app/-s/[storeId]/newsletter/confirm/[token]/page.tsx
 *   /unsubscribe/<token>          app/-s/[storeId]/unsubscribe/[token]/page.tsx
 *   /reviews/unsubscribe?t=       app/-s/[storeId]/reviews/unsubscribe/page.tsx
 *   /track-order                  app/-s/[storeId]/track-order/page.tsx (shopper not signed in)
 *
 * Each case is what the page's data helpers answered (the token checks themselves are Rust unit
 * tests against values the TypeScript functions computed, `token_pages::tests`). The forms:
 * React writes a server action (`action="javascript:throw ..."` in a server render) where Rust
 * writes a plain form posting to `/theme-actions/<name>` (feat/plain-form-actions). The action
 * stubs below record, in render order, which plain form each React form stands for (`forms`);
 * the Rust test swaps each React form's action for that plain form before comparing.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to a copy of
 * apps/storefront/src (`./sf/`), with a tsconfig whose `paths` name React DOM (any installed copy),
 * `react` → a shim re-exporting React with `useActionState` giving `case.state` (and recording
 * the track-order form), `@/*` → `./sf/*`, `@commerce/money` → packages/money/src, and stubs
 * reading `globalThis.__tok` (the case being drawn) for `@commerce/config` (settingsSecret),
 * `@commerce/core` (codConfirmView → view, newsletterSignupForToken → signup,
 * verifyUnsubscribeToken → verified, customerSubscription → sub), `@commerce/plugin-reviews/server`
 * (openUnsubscribeToken → valid), `@/lib/store-context`, `@/lib/customer-session` (signed out),
 * the five action modules, and `@/components/theme/page-styles` → null (React hoists its link into
 * the head).
 *
 *   sed 's#../../../storefront/src/#./sf/#' <this file> > <dir>/gen.tsx
 *   cd <dir> && bun --no-env-file gen.tsx <blocks_token_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import CodConfirmPage from '../../../storefront/src/app/-s/[storeId]/cod/[token]/page'
import NewsletterConfirmPage from '../../../storefront/src/app/-s/[storeId]/newsletter/confirm/[token]/page'
import ReviewEmailsPage from '../../../storefront/src/app/-s/[storeId]/reviews/unsubscribe/page'
import TrackOrderPage from '../../../storefront/src/app/-s/[storeId]/track-order/page'
import UnsubscribePage from '../../../storefront/src/app/-s/[storeId]/unsubscribe/[token]/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_blocks_token_pages.tsx <blocks_token_cases.json>')

type View = {
  orderNumber: number
  totalPaise: number
  items: number
  status: string | null
  canCancel: boolean
}
type Case = {
  name: string
  page: 'cod' | 'newsletter' | 'unsubscribe' | 'review' | 'track'
  /** The token in the page's address (path segment, or `?t=`). */
  token: string
  /** The query as Next's `searchParams` gives it. */
  query: Record<string, string | string[]>
  view?: View | null
  signup?: { email: string; status: 'pending' | 'confirmed' } | null
  verified?: { storeId: string; customerId: string } | null
  sub?: { email: string | null; acceptsMarketing: boolean; unsubscribedAt: string | null } | null
  valid?: boolean
  state?: { status: 'idle' | 'not-found' | 'limited' }
}

const T = 'f0f0f0f0-0000-4000-8000-000000000001.1799999999999.mac_-x'
const view = (over: Partial<View> = {}): View => ({
  orderNumber: 1042,
  totalPaise: 129_900,
  items: 2,
  status: 'pending',
  canCancel: true,
  ...over,
})
const me = { storeId: 'store', customerId: 'c1' }

const cases: Case[] = [
  { name: 'cod-invalid', page: 'cod', token: 'x', query: {}, view: null },
  { name: 'cod-ask', page: 'cod', token: T, query: {}, view: view() },
  {
    name: 'cod-ask-one-item',
    page: 'cod',
    token: T,
    query: {},
    view: view({ items: 1, totalPaise: 123_456_789 }),
  },
  {
    name: 'cod-ask-paise',
    page: 'cod',
    token: T,
    query: {},
    view: view({ totalPaise: 129_950, status: null }),
  },
  {
    name: 'cod-ask-no-cancel',
    page: 'cod',
    token: T,
    query: {},
    view: view({ canCancel: false, status: 'unconfirmed' }),
  },
  {
    name: 'cod-ask-zero',
    page: 'cod',
    token: T,
    query: {},
    view: view({ items: 0, totalPaise: 0 }),
  },
  {
    name: 'cod-confirmed',
    page: 'cod',
    token: T,
    query: { done: 'confirmed' },
    view: view({ status: 'confirmed' }),
  },
  {
    name: 'cod-confirmed-no-done',
    page: 'cod',
    token: T,
    query: {},
    view: view({ status: 'confirmed' }),
  },
  {
    name: 'cod-cancelled',
    page: 'cod',
    token: T,
    query: { done: 'cancelled' },
    view: view({ status: 'cancelled', canCancel: false }),
  },
  {
    name: 'cod-shipped',
    page: 'cod',
    token: T,
    query: { done: 'shipped' },
    view: view({ canCancel: false }),
  },
  {
    name: 'cod-shipped-answered',
    page: 'cod',
    token: T,
    query: { done: 'shipped' },
    view: view({ status: 'confirmed' }),
  },
  { name: 'cod-done-invalid', page: 'cod', token: T, query: { done: 'invalid' }, view: view() },
  {
    name: 'cod-done-twice',
    page: 'cod',
    token: T,
    query: { done: ['shipped', 'x'] },
    view: view(),
  },
  { name: 'cod-done-empty', page: 'cod', token: T, query: { done: '' }, view: view() },
  { name: 'cod-token-escaped', page: 'cod', token: 'a"b<c>&d', query: {}, view: view() },
  { name: 'newsletter-invalid', page: 'newsletter', token: 'x', query: {}, signup: null },
  {
    name: 'newsletter-ask',
    page: 'newsletter',
    token: T,
    query: {},
    signup: { email: 'a&b@shop.in', status: 'pending' },
  },
  {
    name: 'newsletter-done',
    page: 'newsletter',
    token: T,
    query: {},
    signup: { email: 'me@shop.in', status: 'confirmed' },
  },
  {
    name: 'unsubscribe-invalid',
    page: 'unsubscribe',
    token: 'x',
    query: {},
    verified: null,
    sub: null,
  },
  {
    name: 'unsubscribe-other-store',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: { storeId: 'other', customerId: 'c1' },
    sub: { email: 'a@b.in', acceptsMarketing: true, unsubscribedAt: null },
  },
  {
    name: 'unsubscribe-no-customer',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: me,
    sub: null,
  },
  {
    name: 'unsubscribe-no-email',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: me,
    sub: { email: null, acceptsMarketing: true, unsubscribedAt: null },
  },
  {
    name: 'unsubscribe-empty-email',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: me,
    sub: { email: '', acceptsMarketing: true, unsubscribedAt: null },
  },
  {
    name: 'unsubscribe-subscribed',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: me,
    sub: { email: '<me>@shop.in', acceptsMarketing: true, unsubscribedAt: null },
  },
  {
    name: 'unsubscribe-out',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: me,
    sub: { email: 'me@shop.in', acceptsMarketing: false, unsubscribedAt: null },
  },
  {
    name: 'unsubscribe-out-dated',
    page: 'unsubscribe',
    token: T,
    query: {},
    verified: me,
    sub: { email: 'me@shop.in', acceptsMarketing: true, unsubscribedAt: '2026-12-01T00:00:00Z' },
  },
  { name: 'review-invalid', page: 'review', token: 'x', query: { t: 'x' }, valid: false },
  {
    name: 'review-invalid-done',
    page: 'review',
    token: 'x',
    query: { t: 'x', done: '1' },
    valid: false,
  },
  { name: 'review-ask', page: 'review', token: 'eyJr.sig', query: { t: 'eyJr.sig' }, valid: true },
  {
    name: 'review-done',
    page: 'review',
    token: 'eyJr.sig',
    query: { t: 'eyJr.sig', done: '1' },
    valid: true,
  },
  {
    name: 'review-done-empty',
    page: 'review',
    token: 'eyJr.sig',
    query: { t: 'eyJr.sig', done: '' },
    valid: true,
  },
  {
    name: 'review-token-escaped',
    page: 'review',
    token: '"&<>',
    query: { t: '"&<>' },
    valid: true,
  },
  { name: 'track-idle', page: 'track', token: '', query: {}, state: { status: 'idle' } },
  {
    name: 'track-not-found',
    page: 'track',
    token: '',
    query: { error: 'not-found' },
    state: { status: 'not-found' },
  },
  {
    name: 'track-limited',
    page: 'track',
    token: '',
    query: { error: 'limited' },
    state: { status: 'limited' },
  },
]

const g = globalThis as {
  __tok?: Case
  __forms?: { action: string; fields: [string, string][] }[]
}

async function draw(c: Case) {
  const params = Promise.resolve({ storeId: 'store', token: c.token })
  const searchParams = Promise.resolve(c.query)
  switch (c.page) {
    case 'cod':
      return CodConfirmPage({ params, searchParams })
    case 'newsletter':
      return NewsletterConfirmPage({ params })
    case 'unsubscribe':
      return UnsubscribePage({ params })
    case 'review':
      return ReviewEmailsPage({ params, searchParams })
    case 'track':
      return TrackOrderPage({ params })
  }
}

const rows = []
for (const c of cases) {
  g.__tok = c
  g.__forms = []
  const page = await draw(c)
  const html = renderToString(page)
  rows.push({ ...c, forms: g.__forms, html })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
