/**
 * Writes the plain product buy box's fixed parts and test cases for the Rust storefront, exactly
 * as the TypeScript storefront makes them (`apps/storefront/src/lib/plain-html/main-product/`):
 *
 * - `main-product-icons.json`: every `<Icon>` as its SVG pieces (view box and body);
 * - `main-product-defaults.json`: the `MainProduct` defaults on an imported theme;
 * - `main-product-cases.json`: saved section props + product data, and the HTML Next writes;
 * - `richtext-cases.json`: stored body copy and the sanitised HTML (`richtextHtml`);
 * - `main-product.css` (and the storefront's `main-product/styles.generated.ts`): the blocks
 *   stylesheets the React box draws with, comments and spaces taken out.
 *
 * The Rust tests (`src/pages/render/main_product/`) must match every case byte for byte. Run
 * again whenever one of those TS files changes:
 *
 *   cd apps/storefront && bun ../storefront-rs/tools/page_parity/gen_main_product.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ICON_NAMES,
  iconSvg,
  mainProductContent,
  withImportedDefaults,
} from '@commerce/blocks/plain-product'
import { richtextHtml } from '@commerce/blocks/richtext-html'
import {
  BREAKS_CSS,
  BREAKS_ISLAND,
} from '../../../storefront/src/lib/plain-html/main-product/breaks'
import { MAIN_PRODUCT_CSS } from '../../../storefront/src/lib/plain-html/main-product/css'
import {
  EMI_ISLAND,
  emiCardsHtml,
  emiDataScript,
  type PlainEmi,
} from '../../../storefront/src/lib/plain-html/main-product/emi'
import { mainProductHtml } from '../../../storefront/src/lib/plain-html/main-product/html'
import {
  fillReviewsSlot,
  type PlainReviewsWidget,
  REVIEWS_CSS,
  REVIEWS_ISLAND,
  reviewsWidgetHtml,
} from '../../../storefront/src/lib/plain-html/main-product/reviews-widget'
import { MAIN_PRODUCT_ISLAND } from '../../../storefront/src/lib/plain-html/main-product/island'
import { plainSettings } from '../../../storefront/src/lib/plain-html/main-product/settings'
import type {
  PlainImage,
  PlainMainProductInput,
  PlainPolicyPanel,
  PlainProduct,
  PlainVariant,
} from '../../../storefront/src/lib/plain-html/main-product/types'

const out = join(import.meta.dir, '../../src/pages/render/generated')

// Icons: the SVG `iconSvg` writes, split so Rust only fills in the size.
const icons = Object.fromEntries(
  ICON_NAMES.map((name) => {
    const svg = iconSvg(name, 7)
    const head = svg.slice(0, svg.indexOf('>') + 1)
    const viewBox = /viewBox="([^"]*)"/.exec(head)?.[1] ?? ''
    return [name, { viewBox, body: svg.slice(head.length, -'</svg>'.length) }]
  }),
)
writeFileSync(join(out, 'main-product-icons.json'), `${JSON.stringify(icons, null, 1)}\n`)

// The section's defaults on an imported theme: ours, with the imported ones on top.
writeFileSync(
  join(out, 'main-product-defaults.json'),
  `${JSON.stringify(
    {
      defaults: mainProductContent.defaults,
      imported: withImportedDefaults({ type: 'MainProduct', props: {} }).props,
    },
    null,
    1,
  )}\n`,
)

// ---- Cases ----

const img = (n: number, over: Partial<PlainImage> = {}): PlainImage => ({
  url: `https://cdn.example.com/p/${n}.jpg?v=1`,
  alt: n % 3 === 0 ? `Pic "${n}" & <more>` : null,
  contentType: 'image/jpeg',
  variants: null,
  width: null,
  compactUrl: null,
  ...over,
})
const sized = (n: number, width: number | null): PlainImage =>
  img(n, {
    width,
    variants: Object.fromEntries(
      [320, 640, 1280].map((w) => [
        String(w),
        { avif: `/m/${n}-${w}.avif`, webp: `/m/${n}-${w}.webp` },
      ]),
    ),
  })

const variant = (id: string, over: Partial<PlainVariant> = {}): PlainVariant => ({
  id,
  title: `Variant ${id}`,
  pricePaise: 249900,
  mrpPaise: null,
  available: 40,
  purchasable: true,
  optionValueIds: [],
  imageUrl: null,
  imageUrls: [],
  preorder: true,
  preorderRoom: null,
  ...over,
})

const product = (over: Partial<PlainProduct> = {}): PlainProduct => ({
  id: '01a2-prod',
  handle: 'glide-pad',
  title: "Glide Pad 'XL' <Pro> & co",
  vendor: 'Glide',
  productType: 'Mousepads',
  collection: { title: 'Glasspads', url: '/collections/glasspads' },
  images: [img(1), img(2), img(3)],
  options: [],
  variants: [variant('v1')],
  fields: {},
  ...over,
})

const options = [
  {
    id: 'o-size',
    name: 'Size',
    values: [
      { id: 's-m', value: 'M' },
      { id: 's-l', value: 'L' },
      { id: 's-xl', value: 'XL "wide"' },
    ],
  },
  {
    id: 'o-col',
    name: 'Colour',
    values: [
      { id: 'c-b', value: 'Black' },
      { id: 'c-w', value: 'White' },
    ],
  },
]
const grid = (
  over: (size: string, col: string, i: number) => Partial<PlainVariant>,
): PlainVariant[] =>
  options[0].values.flatMap((s, i) =>
    options[1].values.map((c, j) =>
      variant(`v-${s.id}-${c.id}`, {
        title: `${s.value} / ${c.value}`,
        optionValueIds: [s.id, c.id],
        ...over(s.id, c.id, i * 2 + j),
      }),
    ),
  )

const WAIMERS: Record<string, unknown> = {
  id: 'main',
  specRows: 'sensor | Sensor\ndpi | Max DPI\nweight | Weight\ndimensions | Dimensions',
  offerBody:
    '<p>Pay by UPI and we take another 3% off.</p><ol><li>Choose <strong>UPI ID</strong> at checkout.</li><li>Pay the discounted amount — done.</li></ol>',
  showShare: false,
  showSpecs: true,
  accordions: [
    { body: '', title: 'Specification', metafieldKey: 'specification' },
    { body: '', title: 'Package contents', metafieldKey: 'package_contents' },
    {
      body: '<p><strong>Unboxing video</strong> is mandatory.</p><p>Message us.</p>',
      title: 'Warranty & claims',
      metafieldKey: '',
    },
  ],
  showRating: true,
  showVendor: false,
  specFields:
    '## Core\nSensor | spec_sensor | sensor\nMax DPI | spec_dpi | speed\n## Build\nWeight | spec_weight | weight\nMaterial | spec_material | none\nMissing | spec_none | check',
  upiPercent: 3,
  paymentNote: 'Extra 3% off on UPI & bank transfer',
  showEmiHint: true,
  trustBadges: [
    { icon: 'guaranteed', label: '1-Year Warranty' },
    { icon: 'shipping', label: 'Ships within 24-48 business hours' },
    { icon: 'payment', label: 'Secure payments' },
    { icon: 'nope', label: '1.5K+ orders delivered' },
  ],
  deliveryText: 'Ships within 24-48 business hours',
  offerHeading: 'Extra 3% off on UPI & bank transfer',
  showStockBar: true,
  showAssurance: false,
  showAccordions: true,
  stockThreshold: 25,
  whatsappNumber: '+91 93550 74123',
  offerSupportUrl: '',
  showDescription: false,
  showReturnsLine: false,
  showTrustBadges: true,
  showWhatsappAsk: false,
  whatsappMessage: 'Hi Waimers, I have a question about the [product]:',
  showPreorderLink: true,
  offerSupportLabel: 'Still stuck? Message us',
  showPaymentSignals: true,
  trustWhatsappLabel: 'Ask us about this product',
}

const fields = {
  spec_sensor: { text: 'PAW3395', html: 'PAW3395' },
  spec_dpi: { text: '26000', html: '26000' },
  spec_weight: { text: '54 g', html: '54 g' },
  spec_material: { text: 'Glass & "steel"', html: 'Glass &amp; &quot;steel&quot;' },
  package_contents: { text: 'Pad\nCloth', html: '<ul><li>Pad</li><li>Cloth</li></ul>' },
  sensor: { text: 'PAW3395', html: 'PAW3395' },
  dimensions: { text: '490 x 420', html: '490 x 420' },
}
const specField = { text: 'Size: 490 x 420 | mm\nGlass\nEdges: Rounded', html: '<p>x</p>' }

const panels: PlainPolicyPanel[] = [
  {
    title: 'Shipping',
    text: 'Ships in 2 days.',
    href: '/policies/shipping-policy',
    linkLabel: 'Shipping policy',
  },
  {
    title: 'Returns & refunds',
    text: '7 days.',
    href: '/policies/refund-policy',
    linkLabel: 'Refund policy',
  },
]

type Case = {
  name: string
  props: Record<string, unknown>
  rating: { value: number; count: number } | null
  product: PlainProduct
  upiDiscount: PlainMainProductInput['upiDiscount']
  moneyFormat: string | null
  policyPanels: PlainPolicyPanel[]
  launch: PlainMainProductInput['launch']
  preorder: PlainMainProductInput['preorder']
  pricing: PlainMainProductInput['pricing']
  notSoldHere: boolean
}

const base: Omit<Case, 'name'> = {
  props: { id: 'main' },
  rating: null,
  product: product(),
  upiDiscount: null,
  moneyFormat: null,
  policyPanels: [],
  launch: null,
  preorder: null,
  pricing: null,
  notSoldHere: false,
}

const U1 = '01a2ffff-0000-7000-8000-00000000c001'
const U2 = '01a2ffff-0000-7000-8000-00000000c002'
const U3 = '01a2ffff-0000-7000-8000-00000000c003'

const cases: Case[] = [
  { ...base, name: 'one variant, imported defaults' },
  {
    ...base,
    name: 'no images, no collection, product type crumb',
    product: product({ images: [], collection: null }),
  },
  {
    ...base,
    name: 'no images, no crumb',
    product: product({ images: [], collection: null, productType: null }),
  },
  {
    ...base,
    name: 'our defaults switched on, sale, tax note, vendor',
    props: {
      id: 'main',
      showTaxNote: true,
      showSaving: true,
      showVendor: true,
      showDispatchLine: true,
      deliveryText: 'Ships today',
    },
    product: product({ variants: [variant('v1', { mrpPaise: 299900, available: 3 })] }),
  },
  {
    ...base,
    name: 'sale without saving, rupees and paise, Rs format',
    props: { id: 'main', showSaving: false, showStockBar: false },
    moneyFormat: 'Rs. {{amount}}',
    product: product({
      variants: [variant('v1', { pricePaise: 249950, mrpPaise: 300000, available: 2 })],
    }),
  },
  {
    ...base,
    name: 'unpriced',
    product: product({
      variants: [variant('v1', { pricePaise: null, purchasable: false, available: 0 })],
    }),
  },
  {
    ...base,
    name: 'all sold out',
    product: product({ variants: [variant('v1', { available: 0, purchasable: false })] }),
  },
  {
    ...base,
    name: 'untracked stock, no stock bar',
    props: { id: 'main', showStockBar: false },
    product: product({ variants: [variant('v1', { available: 999 })] }),
  },
  {
    ...base,
    name: 'waimers settings, grid of variants, first sold out',
    props: WAIMERS,
    rating: { value: 4.46, count: 12 },
    upiDiscount: { type: 'percent', value: -300 },
    policyPanels: panels,
    product: product({
      options,
      images: [sized(1, 2400), sized(2, 900), img(3), sized(4, null)],
      fields: { ...fields, specification: specField },
      variants: grid((s, c, i) => ({
        available: i === 0 ? 0 : i * 4,
        purchasable: i !== 0,
        mrpPaise: s === 's-l' ? 349900 : null,
        pricePaise: 249900 + i * 10000,
        imageUrl:
          c === 'c-w'
            ? 'https://cdn.example.com/p/2.jpg?v=1'
            : 'https://cdn.example.com/p/4.jpg?v=1',
        imageUrls:
          s === 's-xl'
            ? ['https://cdn.example.com/p/3.jpg?v=1', 'https://cdn.example.com/p/2.jpg?v=1']
            : [],
      })),
    }),
  },
  {
    ...base,
    name: 'swatches by colour, white unavailable',
    props: { ...WAIMERS, uppercaseTitle: true, addToCartStyle: 'solid', trustBadgesLayout: 'grid' },
    rating: { value: 3, count: 0 },
    product: product({
      options: [options[1]],
      images: [sized(1, null), sized(2, null)],
      variants: options[1].values.map((c, i) =>
        variant(`v-${c.id}`, {
          title: c.value,
          optionValueIds: [c.id],
          imageUrl: `https://cdn.example.com/p/${i + 1}.jpg?v=1`,
          available: i === 0 ? 9 : 0,
          purchasable: i === 0,
        }),
      ),
    }),
  },
  {
    ...base,
    name: 'fixed UPI discount, support link, invite stars, returns line',
    props: {
      ...WAIMERS,
      showRatingInvite: true,
      showReturnsLine: true,
      offerSupportUrl: 'https://wa.me/1',
      offerBody: '',
      whatsappNumber: '',
      specFields: '',
      showPolicyPanels: false,
      accordions: [{ title: 'Specification', body: '', metafieldKey: 'specification' }],
      specRows: 'sensor | Sensor\nweight | Weight\ndimensions | Dimensions\nspec_dpi | DPI',
    },
    upiDiscount: { type: 'fixed', value: -5000 },
    product: product({ fields, variants: [variant('v1', { available: 12 })] }),
  },
  {
    ...base,
    name: 'UPI price hidden, plain note, no panel',
    props: { ...WAIMERS, showUpiPrice: false, offerBody: '', offerSupportLabel: '', upiPercent: 0 },
    upiDiscount: null,
    product: product(),
  },
  {
    ...base,
    name: 'store percent without discount hides the note',
    props: { ...WAIMERS },
    upiDiscount: { type: 'percent', value: 200 },
    product: product(),
  },
  {
    ...base,
    name: 'policy panels only, one already written',
    props: {
      id: 'main',
      showAccordions: true,
      accordions: [
        { title: 'Shipping info', body: 'Plain text\n\nsecond para\nline', metafieldKey: '' },
      ],
    },
    policyPanels: panels,
    product: product(),
  },
  {
    ...base,
    name: 'one image, stacked ignored attrs, low stock no bar',
    props: { id: 'main', showStockBar: false, showDispatchLine: true, deliveryText: '  ' },
    product: product({ images: [sized(5, 2000)], variants: [variant('v1', { available: 4 })] }),
  },
  {
    ...base,
    name: 'launch ahead, stock bar and UPI note stand down',
    props: { ...WAIMERS },
    upiDiscount: { type: 'percent', value: -300 },
    launch: { at: '2027-01-05T03:05:00.000Z', when: '5 Jan 2027, 8:35 am', countdown: '11d 3h' },
    product: product({ variants: [variant('v1', { available: 12, purchasable: false })] }),
  },
  {
    ...base,
    name: 'videos first and last',
    product: product({
      images: [
        {
          url: 'https://cdn.test/v/a.mp4',
          alt: null,
          contentType: 'video/mp4',
          variants: null,
          width: null,
          compactUrl: 'https://cdn.test/v/a-small.mp4',
        },
        sized(5, 2000),
        {
          url: 'https://cdn.test/v/b.mp4',
          alt: 'B "clip"',
          contentType: 'video/webm',
          variants: null,
          width: null,
          compactUrl: null,
        },
      ],
    }),
  },
  {
    ...base,
    name: 'pre-order: ship date, deposit kept, note, updates link, badge, returns line',
    props: {
      ...WAIMERS,
      showReturnsLine: true,
      showPreorderBadge: true,
      assuranceReturnsPreorder: 'No returns on "pre-orders".',
    },
    upiDiscount: { type: 'percent', value: -300 },
    preorder: {
      buttonLabel: 'Pre-order <now>',
      shipDate: '30 Jan 2027',
      note: 'Ships around the end of January 2027 & cannot be cancelled.',
      deposit: { payNowPaise: 50000, payLaterPaise: 199900 },
      nonRefundableDays: 10,
      badgeText: null,
      pricePaise: null,
      colours: null,
    },
    product: product({
      options: [{ ...options[0], values: options[0].values.slice(0, 2) }],
      variants: [
        variant('v-a', { title: 'M', optionValueIds: ['s-m'], available: 0, preorderRoom: 3 }),
        variant('v-b', { title: 'L', optionValueIds: ['s-l'], available: 12 }),
      ],
    }),
  },
  {
    ...base,
    name: 'pre-order: no note or date, unlimited, one variant not allowed, solid',
    props: { id: 'main', addToCartStyle: 'solid', showPreorderBadge: false, showStockBar: true },
    preorder: {
      buttonLabel: 'Reserve',
      shipDate: null,
      note: null,
      deposit: { payNowPaise: 25000, payLaterPaise: 224900 },
      nonRefundableDays: null,
      badgeText: null,
      pricePaise: null,
      colours: null,
    },
    product: product({
      variants: [
        variant('v1', { available: 0, purchasable: false, preorder: false }),
        variant('v2', { available: 0 }),
        variant('v3', { available: 0, preorderRoom: 0 }),
      ],
    }),
  },
  {
    ...base,
    name: 'pre-order with a launch ahead',
    props: { ...WAIMERS },
    launch: { at: '2027-01-05T03:05:00.000Z', when: '5 Jan 2027, 8:35 am', countdown: '11d 3h' },
    preorder: {
      buttonLabel: 'Pre-order',
      shipDate: '3 Sept 2027',
      note: 'Arrives soon.',
      deposit: null,
      nonRefundableDays: null,
      badgeText: null,
      pricePaise: null,
      colours: null,
    },
    product: product({ variants: [variant('v1', { available: 0, purchasable: false })] }),
  },
  {
    ...base,
    name: 'pre-order campaign: badge, price, button and badge colours',
    props: { ...WAIMERS, showPreorderBadge: true },
    preorder: {
      buttonLabel: 'Pre-order <early>',
      shipDate: '30 Jan 2027',
      note: 'Campaign note & more.',
      deposit: { payNowPaise: 40000, payLaterPaise: 159920 },
      nonRefundableDays: 7,
      badgeText: 'Early <bird>',
      pricePaise: 199920,
      colours: { buttonBackground: '#112233', buttonText: '#fff', badgeBackground: null, badgeText: '#abcdef' },
    },
    product: product({
      options: [{ ...options[0], values: options[0].values.slice(0, 2) }],
      variants: [
        variant('v-a', { title: 'M', optionValueIds: ['s-m'], available: 0 }),
        variant('v-b', { title: 'L', optionValueIds: ['s-l'], available: 12 }),
      ],
    }),
  },
  {
    ...base,
    name: 'pre-order campaign: badge only, no colours, solid',
    props: { id: 'main', addToCartStyle: 'solid' },
    preorder: {
      buttonLabel: 'Reserve',
      shipDate: null,
      note: null,
      deposit: null,
      nonRefundableDays: null,
      badgeText: 'Batch 2',
      pricePaise: null,
      colours: { buttonBackground: null, buttonText: null, badgeBackground: '#000', badgeText: null },
    },
    product: product({ variants: [variant('v1', { available: 0 })] }),
  },
  {
    ...base,
    name: 'market: AED x99, a fixed catalog price with compare-at, sale converts',
    props: { ...WAIMERS, showTaxNote: false, showPaymentSignals: false, showSaving: true },
    pricing: {
      currency: 'AED',
      rate: 0.0431,
      adjustmentBp: 250,
      rounding: 'x99',
      fixedMinor: { [U2]: 49900 },
      compareAtFixedMinor: { [U2]: 59900 },
    },
    product: product({
      options: [{ ...options[0] }],
      variants: [
        variant(U1, { title: 'M', optionValueIds: ['s-m'], mrpPaise: 299900 }),
        variant(U2, { title: 'L', optionValueIds: ['s-l'], mrpPaise: 299900 }),
        variant(U3, { title: 'XL', optionValueIds: ['s-xl'], available: 3 }),
      ],
    }),
  },
  {
    ...base,
    name: 'market: JPY whole, compare-at hidden, not sold here, pre-order deposit',
    props: { id: 'main', showSaving: true },
    pricing: {
      currency: 'JPY',
      rate: 1.79,
      adjustmentBp: 0,
      rounding: 'whole',
      hideCompareAt: true,
    },
    notSoldHere: true,
    preorder: {
      buttonLabel: 'Pre-order',
      shipDate: '30 Jan 2027',
      note: null,
      deposit: { payNowPaise: 50000, payLaterPaise: 199900 },
      nonRefundableDays: null,
      badgeText: null,
      pricePaise: null,
      colours: null,
    },
    product: product({
      variants: [variant('v1', { mrpPaise: 299900, available: 0, purchasable: false })],
    }),
  },
  {
    ...base,
    name: 'market: rupees with an adjustment, in stock, not sold here',
    pricing: { currency: 'INR', rate: 1, adjustmentBp: 1000, rounding: 'none' },
    notSoldHere: true,
    product: product({
      variants: [variant('v1', { mrpPaise: 299900, available: 12, purchasable: false })],
    }),
  },
]

const caseOut = cases.map((c) => {
  const input: PlainMainProductInput = {
    product: c.product,
    settings: plainSettings(c.props, c.rating),
    upiDiscount: c.upiDiscount,
    moneyFormat: c.moneyFormat,
    policyPanels: c.policyPanels,
    launch: c.launch,
    preorder: c.preorder,
    pricing: c.pricing,
    notSoldHere: c.notSoldHere,
  }
  return { ...c, settings: input.settings, html: mainProductHtml(input) }
})
writeFileSync(join(out, 'main-product-cases.json'), `${JSON.stringify(caseOut, null, 1)}\n`)

// ---- Rich copy ----
const rich = [
  '',
  '   ',
  'Plain line',
  'Two\n\nparas\nwith break & <amp>',
  '<p>Hello <strong>world</strong> &amp; <em>you</em></p>',
  '<p>Bad <script>alert(1)</script> gone <style>p{}</style>kept</p>',
  '<div class="x"><span style="color:red">Text</span> in div</div>',
  '<p><a href="https://example.com" target="_blank">ext</a> <a href="/pages/x">rel</a> <a href="javascript:alert(1)">js</a> <a href="//evil.com">pr</a> <a href="mailto:a@b.c" rel="nofollow" target="_self">mail</a></p>',
  '<ul><li>One</li><li>Two &nbsp;space</li></ul><ol><li>A</li></ol>',
  '<h1>Big</h1><h2>Sub</h2><h3>S3</h3><h4>S4</h4><h5>S5</h5><blockquote>Q</blockquote><hr><br>',
  '<p><img src="https://cdn.example.com/a.png" alt="A"> <img src="data:image/png;base64,xx"> <img src="/media/b.png" width="10" onerror="x"></p>',
  '<P CLASS="y">Upper <B>bold</B> <I>it</I> <U>u</U> <S>s</S></P>',
  '<p>Quotes "double" and \'single\' and &quot;ent&quot; &#39;x&#39; &lt;tag&gt; &copy; &rsquo; &mdash; &#8377;</p>',
  '<p>Unclosed <strong>bold</p>',
  '<table><tr><td>cell</td></tr></table>',
  '<p>Line<br/>break<br />two</p>',
  '<p>Emoji 😀 and हिन्दी</p>',
  '<p>One<p>Two</p><ul><li>a<li>b</ul><h2>Head<p>after</p>',
  '<p><a href="">empty</a> <a href="  https://x.com/a?b=1&amp;c=2 " title="t">sp</a> <a href=relative/page>rel</a> <a href="HTTPS://UP.com">up</a> <a href="ftp://f">ftp</a></p>',
  '<p>Stray </strong> close and </p> extra and </br> br</p>',
  '<!-- note --><p>After comment</p><?php x ?>',
  '<p><a href="/a" target="_blank" rel="nofollow">x</a><a target=_blank>no href</a></p>',
  '<p><img src="relative.png" alt=""><img src="https://c.com/x.jpg" alt="" loading="eager"></p>',
  '<p>AT&T &amp R&D 5 > 3 < 4 &#x20B9; &#169;</p>',
  '<ol><li><p>Para in li</p></li></ol><blockquote><p>Quote <em>em</em></p></blockquote>',
  '<p>Tab\there and\r\nCRLF lines</p>',
  '<textarea>dropped <b>x</b></textarea><option>gone</option><p>kept</p>',
  '<a href="https://a.com"><a href="https://b.com">nested</a></a>',
]
writeFileSync(
  join(out, 'richtext-cases.json'),
  `${JSON.stringify(
    rich.map((input) => ({ input, html: richtextHtml(input) })),
    null,
    1,
  )}\n`,
)

// ---- The box's stylesheet ----
// The React page has these in its global CSS (`packages/blocks/src/styles/shared.css`); the plain
// page carries only the files the box's classes are in.
const STYLE_FILES = [
  'component-breadcrumbs.css',
  'component-gallery.css',
  'component-price.css',
  'component-quantity.css',
  'component-offer-modal.css',
  'component-stock-bar.css',
  'section-product.css',
]
const stylesDir = join(import.meta.dir, '../../../../packages/blocks/src/styles')
const css = STYLE_FILES.map((f) =>
  readFileSync(join(stylesDir, f), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{};,>])\s*/g, '$1'),
).join('')
writeFileSync(join(out, 'main-product.css'), css)
writeFileSync(
  join(import.meta.dir, '../../../storefront/src/lib/plain-html/main-product/styles.generated.ts'),
  `// Written by apps/storefront-rs/tools/page_parity/gen_main_product.ts from packages/blocks/src/styles; do not edit.\nexport const MAIN_PRODUCT_STYLES = ${JSON.stringify(css)}\n`,
)
// The box's script and its whole style element text, as the page writes them.
writeFileSync(join(out, 'main-product-island.js'), MAIN_PRODUCT_ISLAND)
writeFileSync(join(out, 'main-product-head.css'), MAIN_PRODUCT_CSS)
// The Quantity breaks cards' rules (appended to that style element) and script (`breaks.ts`).
writeFileSync(join(out, 'main-product-breaks.css'), BREAKS_CSS)
writeFileSync(join(out, 'main-product-breaks-island.js'), BREAKS_ISLAND)
// The EMI & offers widget's rules (`component-emi.css`, minified like the box's) and script.
const emiCss = readFileSync(join(stylesDir, 'component-emi.css'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .replace(/\s*([{};,>])\s*/g, '$1')
writeFileSync(
  join(
    import.meta.dir,
    '../../../storefront/src/lib/plain-html/main-product/emi-styles.generated.ts',
  ),
  `// Written by apps/storefront-rs/tools/page_parity/gen_main_product.ts from packages/blocks/src/styles/component-emi.css; do not edit.\nexport const EMI_STYLES = ${JSON.stringify(emiCss)}\n`,
)
writeFileSync(join(out, 'main-product-emi.css'), emiCss)
writeFileSync(join(out, 'main-product-emi-island.js'), EMI_ISLAND)

// The Reviews app's widget in a theme's reviews slot (`reviews_widget.rs` must write the same bytes).
writeFileSync(join(out, 'main-product-reviews.css'), REVIEWS_CSS)
writeFileSync(join(out, 'main-product-reviews-island.js'), REVIEWS_ISLAND)
const rv = (n: number, o: Partial<PlainReviewsWidget['reviews'][number]> = {}) => ({
  id: `0190aaaa-0000-7000-8000-${String(n).padStart(12, '0')}`,
  rating: [5, 4, 5, 3, 1, 2, 5, 4][n % 8] as number,
  title: n % 3 === 0 ? '' : `Review <${n}> & "quotes"`,
  body: n % 2 ? 'Smooth glide.\nWorth it.' : 'Fast delivery, packed well.',
  name: ['Asha K.', 'ravi', ' émile D. ', '😀 Fan', 'Ömer T.'][n % 5] as string,
  verified: n % 2 === 0,
  helpful: n * 3,
  reply: n % 4 === 1 ? 'Thanks a lot!\nTeam' : null,
  whenLabel: ['Today', 'Yesterday', '3 days ago', '2 weeks ago'][n % 4] as string,
  photos:
    n % 3 === 1
      ? [
          { url: `https://cdn.example.test/r/${n}.jpg`, thumb: `https://cdn.example.test/r/${n}-320.webp` },
          { url: `https://cdn.example.test/r/${n}b.jpg` },
        ]
      : [],
  ...o,
})
const widget = (o: Partial<PlainReviewsWidget> = {}): PlainReviewsWidget => {
  const reviews = o.reviews ?? Array.from({ length: 9 }, (_, i) => rv(i))
  const stars = [0, 0, 0, 0, 0]
  for (const r of reviews) stars[r.rating - 1] = (stars[r.rating - 1] ?? 0) + 1
  const total = stars.reduce((a, n, i) => a + n * (i + 1), 0)
  const n = reviews.length
  return {
    productId: '0190bbbb-0000-7000-8000-000000000001',
    productTitle: 'Glass pad <Type S> & "co"',
    productImage: 'https://cdn.example.test/p/1-160.webp',
    storeName: 'Waimers & Co',
    summary: { rating: n ? Math.round((total / n) * 10) / 10 : 0, count: n, stars },
    reviews,
    write: 'open',
    signInUrl: '/account/login?return_to=%2Fproducts%2Fx%23reviews',
    verifiedOrder: null,
    knownName: '',
    emailKnown: false,
    onlyVerified: false,
    showPhotos: true,
    ...o,
  }
}
const reviewCases: [string, PlainReviewsWidget][] = [
  ['nine reviews, anyone may write', widget()],
  ['no reviews yet', widget({ reviews: [] })],
  ['photos hidden by the store', widget({ showPhotos: false })],
  ['buyers only, signed out', widget({ onlyVerified: true, write: 'signin' })],
  ['buyers only, signed in without an order', widget({ onlyVerified: true, write: 'not_buyer', knownName: 'Asha' })],
  ['buyers only, bought it', widget({ onlyVerified: true, verifiedOrder: 1042, knownName: 'Asha "K"', emailKnown: true })],
  ['six reviews (no Show more)', widget({ reviews: Array.from({ length: 6 }, (_, i) => rv(i)) })],
  ['no picture, one five-star', widget({ productImage: null, reviews: [rv(0, { rating: 5 })] })],
  ['one-star only, no title', widget({ reviews: [rv(3, { rating: 1, title: '' })] })],
]
const slot =
  '<div class="x"><div class="commerce-app-block commerce-app-block--reviews" data-commerce-app-block="reviews"><h2 class="commerce-app-block__heading h4">Customer reviews</h2></div></div>'
writeFileSync(
  join(out, 'main-product-reviews-cases.json'),
  `${JSON.stringify(
    reviewCases.map(([name, w]) => ({ name, widget: w, html: reviewsWidgetHtml(w), filled: fillReviewsSlot(slot, 'W') })),
    null,
    1,
  )}\n`,
)

// The EMI widget's cards for each provider mix and price (`emi.rs` must write the same bytes).
const emiD = (o: Partial<PlainEmi['d']> = {}): PlainEmi['d'] => ({
  offersText: null,
  securedBy: true,
  showDownPayment: true,
  laterAtPayment: false,
  noCostMonths: [],
  credit: true,
  debit: true,
  ...o,
})
const SNAP: PlainEmi['p'][number] = {
  id: 'snapmint',
  min: 150000,
  fee: false,
  terms: [
    [3, 25, 25, 1500, 200000],
    [6, 0, 17.5, 1000, 200000],
    [9, 10, 10.25, 5000, 150000],
  ],
}
const RZP: PlainEmi['p'][number] = {
  id: 'razorpay',
  min: 300000,
  key: 'rzp_live_ABCDEF123',
  banks: [
    ['YESB', 0, [[3, 16], [6, 16], [9, 16]]],
    ['HDFC', 300000, [[3, 15], [6, 15], [12, 15.5]]],
    ['HDFC_DC', 500000, [[3, 14], [6, 14]]],
    ['ICIC', 0, [[3, 13.5], [6, 0]]],
    ['INDB', 0, [[6, 15]]],
    ['BARB', 0, [[3, 14]]],
    ['KKBK', 250000, [[3, 15.99]]],
    ['AMEX', 0, [[3, 12], [6, 12]]],
    ['ZETA', 0, [[3, 18]]],
  ],
}
const VEL: PlainEmi['p'][number] = { id: 'velocity', parts: 3, min: null, max: null, fee: false }
const CF: PlainEmi['p'][number] = { id: 'cashfree', parts: null, min: null, max: null, fee: false }
const emiCase = (name: string, p: PlainEmi['p'], d = emiD(), min = 100000) => ({
  name,
  emi: { t: 'Glass pad', min, p, d } satisfies PlainEmi,
})
const emiCases = [
  emiCase('snapmint plans', [SNAP]),
  emiCase('snapmint estimate', [{ ...SNAP, terms: null }]),
  emiCase('snapmint fee, no down payment shown', [{ ...SNAP, fee: true }], emiD({ showDownPayment: false })),
  emiCase('razorpay banks', [RZP]),
  emiCase('razorpay no-cost 6, debit off, offers line', [RZP], emiD({ noCostMonths: [3, 6], debit: false, offersText: '10% off with HDFC' })),
  emiCase('razorpay credit off, secured off', [RZP], emiD({ credit: false, securedBy: false })),
  emiCase('razorpay + snapmint', [RZP, SNAP]),
  emiCase('razorpay + snapmint + velocity + cashfree', [RZP, SNAP, VEL, CF], emiD({ laterAtPayment: true })),
  emiCase('snapmint + velocity', [SNAP, VEL]),
  emiCase('velocity + razorpay', [VEL, RZP]),
  emiCase('razorpay no banks left', [{ ...RZP, banks: [] }, CF]),
  // Razorpay's banks could not be read: estimated plans, and its own widget in the sheet (`w`).
  {
    ...emiCase('razorpay banks unread (widget)', [{ ...RZP, banks: null }]),
    emi: { ...emiCase('', [{ ...RZP, banks: null }], emiD({ noCostMonths: [6] })).emi, w: 'https://cdn.razorpay.com/widgets/affordability/affordability.js' },
  },
  emiCase('razorpay banks unread + snapmint', [{ ...RZP, banks: null }, SNAP]),
  // The app's Offers card (`productEmiDeals`): the line under the cards and the sheet's title.
  {
    ...emiCase('deals: upi percent, bank offer, codes, free shipping above', [RZP, SNAP]),
    emi: {
      ...emiCase('', [RZP, SNAP]).emi,
      deals: {
        upi: { type: 'percent', value: -500 },
        bankOffers: [{ title: '10% off with HDFC cards', detail: 'Up to ₹1,500' }, { title: 'Axis <b>&', detail: '' }],
        discounts: [
          { code: 'SAVE10', method: 'percent', value: 1000, minSubtotalPaise: 500000, minQuantity: null },
          { code: 'FLAT500', method: 'fixed', value: 50000, minSubtotalPaise: null, minQuantity: 2 },
          { code: null, method: 'percent', value: 1250, minSubtotalPaise: null, minQuantity: null },
          { code: 'SHIPFREE', method: 'free_shipping', value: 0, minSubtotalPaise: 0, minQuantity: null },
        ],
        shipping: { charged: true, freeAbovePaise: 300000 },
      },
    },
  },
  {
    ...emiCase('deals: upi fixed only', [CF]),
    emi: { ...emiCase('', [CF]).emi, deals: { upi: { type: 'fixed', value: -2500 }, bankOffers: [], discounts: [], shipping: null } },
  },
  {
    ...emiCase('deals: store ships free, one automatic fixed', [SNAP]),
    emi: {
      ...emiCase('', [SNAP]).emi,
      deals: {
        upi: null,
        bankOffers: [],
        discounts: [{ code: null, method: 'fixed', value: 99900, minSubtotalPaise: null, minQuantity: null }],
        shipping: { charged: false, freeAbovePaise: null },
      },
    },
  },
  {
    ...emiCase('deals: charged, no free promise (no row)', [VEL]),
    emi: { ...emiCase('', [VEL]).emi, deals: { upi: null, bankOffers: [{ title: 'Bank offer', detail: '' }], discounts: [], shipping: { charged: true, freeAbovePaise: null } } },
  },
]
const emiPrices = [99900, 149900, 199900, 349900, 649900, 1299900, 25000000]
writeFileSync(
  join(out, 'main-product-emi-cases.json'),
  `${JSON.stringify(
    emiCases.flatMap((c) =>
      emiPrices.map((price) => ({
        name: `${c.name} @ ${price}`,
        emi: c.emi,
        price,
        html: emiCardsHtml(c.emi, price),
        data: emiDataScript(c.emi),
      })),
    ),
    null,
    1,
  )}\n`,
)
console.log('wrote', out, caseOut.length, 'cases', css.length, 'bytes of CSS')
