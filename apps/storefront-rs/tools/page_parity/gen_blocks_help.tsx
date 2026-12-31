/**
 * Exact-HTML cases for the Help page (`/help`) on a Blocks theme (Rust `render/help.rs`): React's
 * own `HelpPage` (`app/-s/[storeId]/help/page.tsx`, what the layout's `<main>` holds), awaited
 * with its data given, its async `AccountFrame` awaited in place, then `renderToString`.
 *
 * Each case is the page's inputs: the tab asked for, the checkout branding `storeCheckoutLook`
 * gives (`AccountFrame`), and `loadHelpPage`'s answer (contact, the merchant's FAQ entries, the
 * settings the starter questions read). Rust reads the same inputs, builds the questions itself
 * (`starterFaqs` when there are no entries) and must write the same bytes.
 *
 * Bun finds React from the importing file's folder, so run a copy that sits next to a copy of
 * apps/storefront/src (`./sf/`) and of packages/core/src/{checkout/branding-vars.ts,
 * theme/contrast.ts, theme/fonts.ts} (`./core/`), with a tsconfig whose `paths` name React,
 * React DOM and Next (any installed copy), `@/*` → `./sf/*`, `@commerce/core/checkout-settings`
 * → `./core/checkout/branding-vars.ts`, and these stubs (each a few lines reading
 * `globalThis.__help`, the case being drawn):
 *
 *   next/headers            headers() → a Headers with `x-market-locale: <case.locale>`
 *   @commerce/core          storeCheckoutLook() → { branding: case.branding }
 *   @/lib/store-context     inStore(_, fn) → fn(null)
 *   @/lib/help-page         loadHelpPage() → case.data
 *   @/lib/loyalty-view      storeNameFor() → 'Shop'
 *   @/lib/page-share        pageShare() → {}
 *   @/lib/seo               marketCanonical() → '/help'
 *   @/lib/markets           MARKET_HEADERS = { locale: 'x-market-locale' }
 *   @/components/theme/page-styles   default () => null (React hoists its link into the head)
 *
 *   sed 's#../../../storefront/src/#./sf/#' <this file> > <dir>/gen-blocks-help.tsx
 *   cd <dir> && bun --no-env-file gen-blocks-help.tsx <help_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { isValidElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import HelpPage from '../../../storefront/src/app/-s/[storeId]/help/page'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_blocks_help.tsx <help_cases.json>')

type Facts = {
  cutoff: string
  workingDays: number[]
  transit: { min: number; max: number }
  cod: { on: boolean; limit: string | null }
  emi: boolean
  returns: { open: boolean; windowDays: number }
  warranty: { on: boolean; length: number; unit: 'days' | 'months' | 'years' }
  cancel: boolean
  changeAddress: boolean
}
type Entry = { id: string; topic: string | null; question: string; answer: string }
type Contact = { email: string | null; phone: string | null; whatsapp: string | null }
type Case = {
  name: string
  tab: string | null
  locale: string
  branding: Record<string, unknown>
  data: { contact: Contact; entries: Entry[]; facts: Facts }
}

const facts: Facts = {
  cutoff: '14:00',
  workingDays: [1, 2, 3, 4, 5, 6],
  transit: { min: 3, max: 6 },
  cod: { on: true, limit: '₹10,000' },
  emi: true,
  returns: { open: true, windowDays: 7 },
  warranty: { on: true, length: 12, unit: 'months' },
  cancel: true,
  changeAddress: true,
}
const branding = {
  logo: null,
  accent: '#6C3BAA',
  button: '#6C3BAA',
  font: 'plus-jakarta-sans',
  corners: 'soft',
  summary: { kind: 'solid', colour: '#FFFFFF', image: null },
  trustBadges: true,
}
const all: Contact = {
  email: 'help@shop.in',
  phone: '+91 98765 43210',
  whatsapp: 'https://wa.me/919876543210',
}
const none: Contact = { email: null, phone: null, whatsapp: null }
const entries: Entry[] = [
  { id: 'e1', topic: 'Orders', question: 'Where is my order?', answer: 'Open Orders.' },
  {
    id: 'e2',
    topic: 'Delivery',
    question: 'Do you ship abroad?',
    answer: 'Yes & fast.\nTwo lines.',
  },
  { id: 'e3', topic: null, question: 'Gift <wrap>?', answer: 'Ask "us" at it\'s best.' },
  { id: 'e4', topic: 'Orders', question: 'Can I add to an order?', answer: 'No.' },
]

const cases: Case[] = [
  // Inputs read off www.waimers.in/help on 31 Dec 2026: React drew exactly the live page's main.
  {
    name: 'live-waimers',
    tab: null,
    locale: 'en',
    branding,
    data: {
      contact: { email: 'a@b.in', phone: '9355074123', whatsapp: 'https://wa.me/919355074123' },
      entries: [],
      facts: {
        ...facts,
        cod: { on: true, limit: null },
        returns: { open: false, windowDays: 7 },
        cancel: false,
        changeAddress: false,
      },
    },
  },
  {
    name: 'starter-all-on',
    tab: null,
    locale: 'en',
    branding,
    data: { contact: all, entries: [], facts },
  },
  {
    name: 'starter-all-off',
    tab: 'faq',
    locale: 'en',
    branding: {
      ...branding,
      accent: '#FFE600',
      button: '#0A0A0A',
      corners: 'sharp',
      font: 'inter',
    },
    data: {
      contact: none,
      entries: [],
      facts: {
        ...facts,
        cod: { on: false, limit: null },
        emi: false,
        returns: { open: false, windowDays: 30 },
        warranty: { on: false, length: 12, unit: 'months' },
        cancel: false,
        changeAddress: false,
      },
    },
  },
  {
    name: 'starter-odd-settings',
    tab: null,
    locale: 'en',
    branding: {
      ...branding,
      corners: 'round',
      font: 'ibm-plex-sans',
      summary: {
        kind: 'image',
        colour: '#101010',
        image: { url: 'https://cdn.example/a "b".jpg', alt: '' },
      },
    },
    data: {
      contact: { email: 'a@b.in', phone: null, whatsapp: null },
      entries: [],
      facts: {
        ...facts,
        cutoff: '11:30',
        workingDays: [4, 1, 4],
        transit: { min: 8, max: 2 },
        cod: { on: true, limit: null },
        returns: { open: true, windowDays: 1 },
        warranty: { on: true, length: 0, unit: 'days' },
      },
    },
  },
  {
    name: 'starter-years-and-days',
    tab: null,
    locale: 'en',
    branding: { ...branding, font: 'geist', accent: '#FFFFFF', button: '#777777' },
    data: {
      contact: { email: null, phone: '12345', whatsapp: null },
      entries: [],
      facts: {
        ...facts,
        cutoff: '00:00',
        workingDays: [1, 2, 3, 4, 5, 6, 7],
        warranty: { on: true, length: 24, unit: 'months' },
      },
    },
  },
  {
    name: 'starter-bad-cutoff',
    tab: null,
    locale: 'en',
    branding: { ...branding, font: 'dm-sans' },
    data: {
      contact: all,
      entries: [],
      facts: {
        ...facts,
        cutoff: '25:99',
        workingDays: [7],
        warranty: { on: true, length: 1, unit: 'years' },
      },
    },
  },
  {
    name: 'starter-one-day-warranty',
    tab: null,
    locale: 'en',
    branding: { ...branding, font: 'figtree' },
    data: {
      contact: all,
      entries: [],
      facts: {
        ...facts,
        cutoff: '12:05',
        workingDays: [2, 3],
        warranty: { on: true, length: 1, unit: 'days' },
      },
    },
  },
  {
    name: 'entries-topics',
    tab: null,
    locale: 'en',
    branding: { ...branding, font: 'manrope' },
    data: { contact: all, entries, facts },
  },
  {
    name: 'entries-one-topic',
    tab: 'faq',
    locale: 'en',
    branding,
    data: {
      contact: { email: 'x@y.in', phone: '+91 98765 43210', whatsapp: null },
      entries: entries.filter((e) => e.topic === 'Orders'),
      facts,
    },
  },
  {
    name: 'contact-all',
    tab: 'contact',
    locale: 'en',
    branding,
    data: { contact: all, entries, facts },
  },
  {
    name: 'contact-none',
    tab: 'contact',
    locale: 'en',
    branding,
    data: { contact: none, entries: [], facts },
  },
  {
    name: 'contact-phone-only',
    tab: 'contact',
    locale: 'en',
    branding,
    data: {
      contact: { email: null, phone: '(044) 1234-5678', whatsapp: null },
      entries: [],
      facts,
    },
  },
  {
    name: 'contact-whatsapp-email',
    tab: 'contact',
    locale: 'en',
    branding,
    data: {
      contact: {
        email: 'a&b@shop.in',
        phone: '9876543210',
        whatsapp: 'https://wa.me/919876543210',
      },
      entries: [],
      facts,
    },
  },
  {
    name: 'tab-other',
    tab: 'Contact',
    locale: 'en',
    branding,
    data: { contact: all, entries: [], facts },
  },
]

const g = globalThis as { __help?: Case }

/** The tree with every async component awaited in its place (`AccountFrame`, the page itself). */
async function resolve(node: ReactNode): Promise<ReactNode> {
  if (Array.isArray(node)) return Promise.all(node.map(resolve))
  if (!isValidElement(node)) return node
  const { type, props } = node as { type: unknown; props: Record<string, unknown> }
  if (typeof type === 'function' && type.constructor.name === 'AsyncFunction') {
    return resolve(await (type as (p: unknown) => Promise<ReactNode>)(props))
  }
  if (!('children' in props)) return node
  return {
    ...node,
    props: { ...props, children: await resolve(props.children as ReactNode) },
  } as ReactNode
}

const rows = []
for (const c of cases) {
  g.__help = c
  const page = await HelpPage({
    params: Promise.resolve({ storeId: 'store' }),
    searchParams: Promise.resolve(c.tab === null ? {} : { tab: c.tab }),
  })
  rows.push({ ...c, html: renderToString(await resolve(page)) })
}
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
console.log(`${rows.length} cases`)
