/**
 * Cases for the Blocks product page's Reviews block (`KitProductReviews`) with the Reviews app on
 * (Rust `blocks/product_reviews.rs`): React's `renderToString` of `KitProductReviews` over a
 * `ReviewsWidgetContext` as `productReviews` (apps/storefront/src/lib/reviews.ts) hands it to the
 * page. Each case keeps the widget data and the HTML. Output:
 * `src/pages/render/blocks/testdata/product_below_reviews.json`.
 *
 * Bun finds packages from the importing file's folder and its nearest tsconfig, so run a copy in
 * a folder outside the repo (Bun loads a `.env` from the working folder) that holds copies of
 * packages/blocks/src (`./src/`) and packages/richtext/src (`./richtext/`), and a tsconfig whose
 * `paths` name `react`, `react/*`, `react-dom`, `react-dom/*` by an installed checkout's
 * packages/blocks/node_modules, `@commerce/richtext` → `./richtext/index.ts`,
 * `@commerce/richtext/html` → `./richtext/html.tsx` and `@commerce/blocks/parts` →
 * `./src/parts/reviews.ts`:
 *
 *   sed -e 's#../../../../packages/blocks/src/#./src/#' <this file> > <dir>/gen.tsx
 *   cd <dir> && bun --no-env-file gen.tsx <out.json>
 *
 * Nothing is read from a database: which reviews are published (and their order) is the
 * loader's (`main_product/reviews_widget.rs::load`, shared with the plain product page).
 */
import { writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import KitProductReviews from '../../../../packages/blocks/src/components/blocks-kit/product-page/kit-product-reviews'
import type {
  PublicReviewCard,
  ReviewsWidgetContext,
} from '../../../../packages/blocks/src/types'

const [out] = process.argv.slice(2)
if (!out) throw new Error('usage: gen_blocks_reviews.tsx <out.json>')

const review = (n: number, over: Partial<PublicReviewCard> = {}): PublicReviewCard => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  rating: 5 - (n % 5),
  title: `Review ${n}`,
  body: `Body of review ${n}.`,
  name: `Buyer ${n}.`,
  verified: n % 2 === 0,
  helpful: n % 3,
  reply: null,
  whenLabel: `${n} days ago`,
  photos: [],
  ...over,
})

const stars = (list: PublicReviewCard[]) =>
  [1, 2, 3, 4, 5].map((s) => list.filter((r) => r.rating === s).length)

const summaryOf = (list: PublicReviewCard[]) => {
  const count = list.length
  const total = list.reduce((a, r) => a + r.rating, 0)
  return { rating: count ? Math.round((total / count) * 10) / 10 : 0, count, stars: stars(list) }
}

const context = (
  reviews: PublicReviewCard[],
  over: Partial<ReviewsWidgetContext> = {},
): ReviewsWidgetContext => ({
  productId: '11111111-1111-4111-8111-111111111111',
  productTitle: '8K Dongle',
  productImage: 'https://cdn.example.com/p/dongle-160.webp',
  storeName: 'Waimers',
  summary: summaryOf(reviews),
  reviews,
  write: 'open',
  signInUrl: '/account/login?return_to=%2Fproducts%2F8k-dongle%23reviews',
  verifiedOrder: null,
  requestToken: null,
  knownName: '',
  emailKnown: false,
  openForm: false,
  onlyVerified: false,
  showPhotos: true,
  aiSummary: null,
  questions: [],
  ...over,
})

const photo = (n: number, thumb = true) => ({
  url: `https://cdn.example.com/r/${n}.jpg`,
  ...(thumb ? { thumb: `https://cdn.example.com/r/${n}-320.webp` } : {}),
})

const three = [
  review(1, { reply: 'Thanks for the kind words!\nSee you again.', helpful: 12 }),
  review(2, { title: '', body: 'Line one\nLine two' }),
  review(3, { rating: 3 }),
]
const withPhotos = [
  review(1, { photos: [photo(1), photo(2, false)] }),
  review(2),
  review(3, { photos: [photo(3)] }),
  review(4, { rating: 1 }),
]
const many = Array.from({ length: 14 }, (_, i) => review(i + 1))

const cases: { name: string; widget: ReviewsWidgetContext }[] = [
  { name: 'no reviews', widget: context([]) },
  {
    name: 'no reviews, signed out, only buyers',
    widget: context([], { write: 'signin', onlyVerified: true, productImage: null }),
  },
  { name: 'some reviews', widget: context(three) },
  {
    name: 'some reviews, signed in buyer',
    widget: context(three, {
      onlyVerified: true,
      verifiedOrder: 2042,
      knownName: 'Asha R.',
      emailKnown: true,
    }),
  },
  { name: 'not a buyer', widget: context(three, { write: 'not_buyer', onlyVerified: true }) },
  { name: 'photos', widget: context(withPhotos) },
  { name: 'photos off', widget: context(withPhotos, { showPhotos: false }) },
  { name: 'many pages', widget: context(many) },
  {
    name: 'half star and odd bars',
    widget: context(three, { summary: { rating: 4.3, count: 6, stars: [1, 0, 2, 0, 3] } }),
  },
  {
    name: 'escaping',
    widget: context(
      [
        review(1, {
          name: ' <émile> & "co"',
          title: 'Fast & <b>light</b>',
          body: 'It\'s "great" <script>alert(1)</script>\n& more',
          reply: 'We <3 you & "yours"',
          photos: [{ url: 'https://cdn.example.com/r/a.jpg?x=1&y="2"' }],
        }),
      ],
      {
        storeName: 'Tom & "Jerry\'s" <Shop>',
        productTitle: 'Pad "Pro" <XL> & more',
        productImage: 'https://cdn.example.com/p/a.webp?w=160&h="1"',
        knownName: 'O\'Neil <x>',
        signInUrl: '/account/login?return_to=%2Fproducts%2Fa%26b%23reviews',
        write: 'signin',
        onlyVerified: true,
      },
    ),
  },
]

const result = cases.map((c) => ({
  name: c.name,
  widget: c.widget,
  html: renderToString(createElement(KitProductReviews, { reviews: c.widget, text: null })),
}))

writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`)
