/**
 * Exact-HTML cases for the checkout form's server HTML (`/checkout`, `/checkout/now`; Rust
 * checkout step 10, `render/checkout_page/`): React's own `CheckoutForm`
 * (`components/checkout/checkout-form.tsx`) with the props `app/-s/[storeId]/checkout/page.tsx`
 * gives it, drawn with `renderToString`. That is the first paint a shopper gets before the form
 * hydrates (the draft, the remembered details and the courier quote all come after, in effects).
 * `PixelTrack` draws nothing.
 *
 * Only the shapes Rust draws are cases: a guest in India, signing in first (the default), with
 * the phone code step off and no saved addresses. A signed-in shopper, a guest back from a
 * failed payment, the phone code step, a market abroad, a deposit pre-order and the EMI app's
 * plans line are hand-backs (`checkout_page::hand_back`, tested in Rust).
 *
 * It also writes the drawings Rust needs as data (`assets`): every `CheckoutIcon` and the
 * payment logos (`PAYMENT_LOGOS`, data URIs), so both sides draw the same bytes.
 *
 * Bun finds React from the importing file's folder, so run a copy next to a copy of the
 * storefront and the packages (see checkout_page_stubs/setup.sh):
 *
 *   checkout_page_stubs/setup.sh <dir> && cd <dir> && bun --no-env-file gen-checkout-page.tsx <cases.json> <assets.json>
 *
 * then copy them to src/pages/render/checkout_page/testdata/checkout_page_cases.json and
 * src/pages/render/checkout_page/assets.json.
 */
import { writeFileSync } from 'node:fs'
import { defaultCheckoutSettings } from '@commerce/core/checkout-settings'
import { renderToString } from 'react-dom/server'
import CheckoutForm from '../../../storefront/src/components/checkout/checkout-form'
import CheckoutIcon from '../../../storefront/src/components/checkout/checkout-icon'
import { PAYMENT_LOGOS } from '../../../storefront/src/lib/payment-logos'

const [out, assetsOut] = process.argv.slice(2)
if (!out || !assetsOut) throw new Error('usage: gen_checkout_page.tsx <cases.json> <assets.json>')

type Row = Record<string, unknown>

const ICONS = [
  'back',
  'chevron',
  'lock',
  'check',
  'alert',
  'phone',
  'card',
  'cash',
  'bank',
  'truck',
  'tag',
  'gift',
  'clock',
  'mail',
  'edit',
  'trash',
  'plus',
  'minus',
  'user',
  'plane',
  'copy',
  'pin',
  'search',
  'spinner',
  'chat',
  'shield',
  'bag',
  'whatsapp',
  'refresh',
  'key',
  'arrow',
  'download',
  'package',
  'packageCheck',
  'star',
  'camera',
] as const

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
  logoUrl: 'https://cdn.shop.in/logo.png',
  logoDarkUrl: null,
  contactPhone: null,
}

function line(over: Row): Row {
  return {
    id: 'l-1',
    variantId: 'v-1',
    productId: 'p-1',
    productHandle: 'claw-aquila',
    productTitle: 'Claw Aquila "Pro" & pad',
    variantTitle: 'Black',
    quantity: 1,
    unitPricePaise: 249900,
    linePaise: 249900,
    available: 10,
    imageUrl: 'https://cdn.shop.in/p/1.jpg',
    imageVariants: {
      '160': { webp: 'https://cdn.shop.in/p/1-160.webp' },
      '480': { webp: 'https://cdn.shop.in/p/1-480.webp' },
    },
    giftCard: false,
    requiresShipping: true,
    preorder: false,
    preorderNote: null,
    preorderBadge: null,
    preorderColours: null,
    saleEndedFromPaise: null,
    dealExtra: null,
    ...over,
  }
}

function cart(lines: Row[], over: Row = {}): Row {
  const subtotal = lines.reduce((s, l) => s + (l.linePaise as number), 0)
  return {
    id: 'c-1',
    status: 'open',
    lines,
    itemCount: lines.reduce((n, l) => n + (l.quantity as number), 0),
    subtotalPaise: subtotal,
    discountCode: null,
    ...over,
  }
}

const razorpay = { id: 'razorpay', label: 'Razorpay' }
const cod = { id: 'cod', label: 'Cash on delivery' }
const policies = [
  { type: 'terms-of-service', title: 'Terms of service', href: '/policies/terms-of-service' },
  { type: 'privacy-policy', title: 'Privacy policy', href: '/policies/privacy-policy' },
  { type: 'refund-policy', title: 'Refund policy', href: '/policies/refund-policy' },
]

function settings(over: Row = {}): Row {
  const base = structuredClone(defaultCheckoutSettings) as Row
  for (const [k, v] of Object.entries(over)) {
    base[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(base[k] as Row), ...v } : v
  }
  return base
}

type Case = { name: string; path?: string; search?: string; props: Row }

const cases: Case[] = [
  {
    name: 'guest-razorpay-cod',
    props: {
      cart: cart([
        line({}),
        line({
          id: 'l-2',
          variantId: 'v-2',
          productId: 'p-2',
          productTitle: 'Hitscan Hyperlight',
          variantTitle: 'Default',
          quantity: 2,
          unitPricePaise: 99900,
          linePaise: 199800,
          imageUrl: null,
          imageVariants: undefined,
        }),
      ]),
      methods: [{ ...razorpay, methods: undefined }, cod],
      discount: null,
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings(),
      text: {},
      methodRules: [],
      phoneCode: null,
      countries: ['IN'],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: false,
      policies,
      look,
      emiMinPaise: null,
      emiOffers: null,
      pay: null,
      returned: null,
      signIn: { methods: ['email'], checkout: 'guest', options: null },
    },
  },
  {
    name: 'code-and-break-split-name-notes',
    props: {
      cart: cart(
        [
          line({ quantity: 2, linePaise: 499800 }),
          line({
            id: 'l-3',
            variantId: 'v-3',
            productId: 'p-3',
            productTitle: 'Glass pad <XL>',
            variantTitle: 'Frost',
            unitPricePaise: 0,
            linePaise: 0,
            listPricePaise: 149900,
            dealExtra: { kind: 'gift' },
          }),
        ],
        { discountCode: 'WELCOME10' },
      ),
      methods: [
        {
          ...razorpay,
          methods: ['upi', 'card', 'netbanking'],
          adjustment: { type: 'percent', value: -200, label: 'UPI discount' },
        },
        { ...cod, adjustment: { type: 'fixed', value: 4900, label: 'COD fee' } },
      ],
      discount: {
        code: 'WELCOME10',
        label: 'WELCOME10 (10% off)',
        amountPaise: 49980,
        freeShipping: false,
        codeRejected: null,
        breaks: {
          'l-1': { items: 2, percent: 10, savedPaise: 49980, groupSavedPaise: 49980 },
        },
      },
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings({
        gstin: true,
        orderNotes: true,
        recommendedMethod: 'cod',
        email: 'optional',
        fields: { name: 'split', company: 'optional', line2: 'required' },
      }),
      text: {
        summary: 'Your bag',
        placeOrder: 'Buy now',
        'fields.state': 'State / UT',
        'sections.label.address': 'Ship to',
        taxes: 'GST included',
      },
      methodRules: [],
      phoneCode: null,
      countries: ['IN'],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: true,
      policies: policies.slice(0, 2),
      look: { ...look, logoDarkUrl: 'https://cdn.shop.in/logo-dark.png?v=1&x=2' },
      emiMinPaise: null,
      emiOffers: null,
      pay: null,
      returned: null,
      signIn: { methods: ['email'], checkout: 'guest', options: null },
    },
  },
  {
    name: 'account-required-sms-whatsapp-social',
    props: {
      cart: cart([line({ productTitle: '  éclair mouse', imageUrl: null, imageVariants: undefined })]),
      methods: [
        { id: 'decentro', label: 'UPI' },
        { id: 'manual', label: 'UPI ID', manualKinds: ['upi'] },
        { ...cod, adjustment: { type: 'fixed', value: 4900, label: '' } },
      ],
      discount: {
        code: null,
        label: 'Automatic 5%',
        amountPaise: 12495,
        freeShipping: false,
        codeRejected: null,
      },
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings({ recommendedMethod: 'none' }),
      text: {},
      methodRules: [],
      phoneCode: null,
      countries: ['IN'],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: false,
      policies,
      look: {
        ...look,
        logoUrl: null,
        storeName: '',
        contactPhone: '98765 43210',
        branding: { ...branding, trustBadges: false, corners: 'sharp' },
      },
      emiMinPaise: null,
      emiOffers: null,
      pay: null,
      returned: null,
      signIn: {
        methods: ['sms', 'whatsapp'],
        checkout: 'account_required',
        options: { truecaller: true, social: ['google', 'apple'], passkeys: true },
      },
    },
  },
  {
    name: 'buy-now-preorder-emi-hint-test-mode',
    path: '/checkout/now',
    search: 'step=payment&pay=razorpay_emi',
    props: {
      cart: cart([
        line({
          preorder: true,
          preorderNote: 'Ships in the week of 20 Jan.\nWe will tell you when it leaves.',
          saleEndedFromPaise: 229900,
          quantity: 3,
          linePaise: 749700,
        }),
      ]),
      methods: [
        { id: 'cashfree', label: 'Cashfree', methods: ['card', 'netbanking'], test: true },
        { id: 'snapmint', label: 'Snapmint' },
        { ...razorpay, methods: ['card', 'emi'] },
        { id: 'manual', label: 'Bank deposit', manualKinds: ['upi', 'bank'] },
      ],
      discount: null,
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings({ minimumOrderPaise: 1000000, fields: { company: 'required', line2: 'hidden' } }),
      text: {},
      methodRules: [],
      phoneCode: null,
      countries: ['IN'],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: false,
      policies: [],
      look: {
        ...look,
        branding: { ...branding, summary: { kind: 'image', colour: '#000000', image: { url: 'https://cdn.shop.in/bg.jpg' } } },
      },
      emiMinPaise: 100000,
      emiOffers: null,
      pay: 'razorpay_emi',
      returned: null,
      signIn: { methods: ['email', 'sms'], checkout: 'guest', options: { truecaller: false, social: [], passkeys: false } },
    },
  },
  {
    name: 'cod-only-rule-hides-nothing-left',
    props: {
      cart: cart([line({ variantTitle: '', quantity: 1 })]),
      methods: [cod],
      discount: {
        code: null,
        label: null,
        amountPaise: 0,
        freeShipping: false,
        codeRejected: 'min_subtotal',
      },
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings({ recommendedMethod: 'cod' }),
      text: {},
      methodRules: [],
      phoneCode: null,
      countries: [],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: false,
      policies: policies.slice(2),
      look,
      emiMinPaise: 500000,
      emiOffers: null,
      pay: null,
      returned: null,
      signIn: { methods: ['whatsapp'], checkout: 'guest', options: null },
    },
  },
  {
    name: 'cod-over-limit-pay-snapmint-one-item',
    search: 'pay=snapmint',
    props: {
      cart: cart([line({ productTitle: "Pad 'Zero'", imageUrl: 'https://cdn.shop.in/p/2.jpg', imageVariants: undefined })]),
      methods: [
        cod,
        { id: 'snapmint', label: 'Snapmint', adjustment: { type: 'fixed', value: 9900, label: 'EMI fee' } },
        { id: 'decentro', label: 'UPI', adjustment: { type: 'percent', value: -150, label: '' } },
        { ...razorpay, methods: ['netbanking', 'wallet'] },
      ],
      discount: null,
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings({ recommendedMethod: 'cod', cod: { maxOrderPaise: 100000 }, fields: { name: 'full', company: 'hidden', line2: 'optional' } }),
      text: { summary: '', 'fields.name': 'Name "on parcel"', placeOrder: 'x', notAKey: 'y' },
      methodRules: [],
      phoneCode: null,
      countries: ['IN'],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: false,
      policies,
      look: { ...look, storeName: 'Tom\'s <Keys>', contactPhone: '+44 20 7946 0958', branding: { ...branding, corners: 'round', accent: '#FFE600' } },
      emiMinPaise: 0,
      emiOffers: null,
      pay: 'snapmint',
      returned: null,
      signIn: { methods: ['email'], checkout: 'account_required', options: { truecaller: true, social: ['facebook'], passkeys: true } },
    },
  },
  {
    name: 'no-way-to-pay',
    props: {
      cart: cart([line({})]),
      methods: [],
      discount: null,
      customer: null,
      addresses: [],
      storeCreditPaise: 0,
      deposit: { laterPaise: 0, nonRefundableDays: null },
      settings: settings(),
      text: {},
      methodRules: [],
      phoneCode: null,
      countries: ['IN'],
      defaultCountry: 'IN',
      abroadStore: null,
      orderSharing: false,
      policies,
      look,
      emiMinPaise: null,
      emiOffers: null,
      pay: null,
      returned: null,
      signIn: { methods: ['email'], checkout: 'guest', options: null },
    },
  },
]

const rendered = cases.map((c) => {
  ;(globalThis as { CK_PATH?: string }).CK_PATH = c.path ?? '/checkout'
  ;(globalThis as { CK_SEARCH?: string }).CK_SEARCH = c.search ?? ''
  // biome-ignore lint/suspicious/noExplicitAny: the props are the page's, as JSON.
  const html = renderToString(<CheckoutForm {...(c.props as any)} />)
  return { name: c.name, path: c.path ?? '/checkout', search: c.search ?? '', props: c.props, html }
})

const icons = Object.fromEntries(
  ICONS.map((name) => {
    const svg = renderToString(<CheckoutIcon name={name} className="X" />)
    const body = svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'))
    return [name, body]
  }),
)

writeFileSync(out, `${JSON.stringify(rendered, null, 1)}\n`)
writeFileSync(assetsOut, `${JSON.stringify({ icons, logos: PAYMENT_LOGOS }, null, 1)}\n`)
console.log(`wrote ${rendered.length} cases to ${out}`)
