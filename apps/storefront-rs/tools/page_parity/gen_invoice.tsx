/**
 * Exact-HTML cases for the draft invoice link page (`/checkout/invoice/<token>`) on a Blocks theme
 * (Rust `render/thank_you/invoice.rs`): the "no longer valid" branch of
 * `app/-s/[storeId]/checkout/invoice/[token]/page.tsx`, React's own `CheckoutShell` with the same
 * paragraph, drawn with `renderToString`. That is what the storefront layout's `<main>` holds.
 * A payable invoice (its Pay button, a server action) is Next's; a paid one is a redirect.
 *
 * The pre-order balance link (`/checkout/balance/<token>`, `balance: true`) draws the same shell with
 * its own paragraph (`balanceContent`): every look is drawn for both pages.
 *
 * Each case is the checkout look (`storeCheckoutLook` + `withThemeLogo`).
 *
 *   thank_you_stubs/setup.sh <dir> && cd <dir> && bun --no-env-file gen-invoice.tsx <invoice_cases.json>
 */
import { writeFileSync } from 'node:fs'
import { renderToString } from 'react-dom/server'
import CheckoutShell from '../../../storefront/src/components/checkout/checkout-shell'
import {
  balanceContent,
  invoiceContent as content,
} from '../../../storefront/src/data/checkout'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_invoice.tsx <invoice_cases.json>')

type Row = Record<string, unknown>

const branding = {
  logo: null,
  accent: '#6C3BAA',
  button: '#6C3BAA',
  font: 'plus-jakarta-sans',
  corners: 'soft',
  summary: { kind: 'solid', colour: '#FFFFFF', image: null },
  trustBadges: true,
}
const look = {
  branding,
  storeName: 'Waimers & Co',
  logoUrl: 'https://cdn.shop.in/logo.png?w=1&h=2',
  logoDarkUrl: null,
  contactPhone: null,
}

const cases: { name: string; look: Row }[] = [
  { name: 'logo', look },
  { name: 'dark-logo', look: { ...look, logoDarkUrl: 'https://cdn.shop.in/logo-dark.png' } },
  { name: 'name-only', look: { ...look, logoUrl: null, storeName: 'Rohan "R" <Keys>' } },
  { name: 'no-name', look: { ...look, logoUrl: null, storeName: '' } },
  {
    name: 'round-image-summary',
    look: {
      ...look,
      branding: {
        ...branding,
        accent: '#0A7D4F',
        button: '#F5C518',
        font: 'inter',
        corners: 'round',
        summary: { kind: 'image', colour: '#101010', image: { mediaId: 'm1', url: 'https://cdn.shop.in/bg "1".jpg' } },
      },
    },
  },
  {
    name: 'sharp',
    look: { ...look, branding: { ...branding, corners: 'sharp', font: 'geist', accent: '#FFFFFF' } },
  },
]

const rows = [false, true].flatMap((balance) =>
  cases.map((c) => {
    // biome-ignore lint/suspicious/noExplicitAny: the case row stands in for CheckoutLook.
    const anyLook = c.look as any
    const words = balance ? balanceContent : content
    const html = renderToString(
      <CheckoutShell look={anyLook} backHref="/" backLabel={words.back}>
        <p className="rounded-ck bg-ck-soft px-4 py-3 text-[0.9375rem] text-ck-ink">
          {words.unavailable}
        </p>
      </CheckoutShell>,
    )
    return { ...c, name: balance ? `balance-${c.name}` : c.name, balance, html }
  }),
)
writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`)
