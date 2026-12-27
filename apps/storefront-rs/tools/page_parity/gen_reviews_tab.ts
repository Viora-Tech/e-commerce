/**
 * Writes `src/pages/render/generated/reviews-tab-cases.json`: Next's own `reviewsTabHtml` output
 * (`apps/storefront/src/lib/plain-html/reviews-tab.ts`) for a set of tab settings and reviews, which
 * the Rust tests (`reviews_tab.rs`) must write byte for byte. Run again when the TS file changes:
 *
 *   cd apps/storefront && bun ../storefront-rs/tools/page_parity/gen_reviews_tab.ts
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type ReviewsTabData,
  reviewsTabHtml,
  reviewsTabProps,
} from '../../../storefront/src/lib/plain-html/reviews-tab'

const out = join(import.meta.dir, '../../src/pages/render/generated/reviews-tab-cases.json')

const review = (over: Partial<ReviewsTabData['reviews'][number]>) => ({
  id: 'r1',
  rating: 5,
  title: 'Great pad',
  body: 'Smooth glide & fast <stop>.',
  name: 'Asha R.',
  verified: true,
  createdAt: '2026-09-05T10:00:00.000Z',
  product: { title: 'Glide "Pro" pad', handle: 'glide-pro' },
  photos: [],
  photoSets: [],
  ...over,
})

const long = `${'word '.repeat(60)}end, of. it!`

const data = (reviews: ReviewsTabData['reviews'], rating = 4.6, count = 12): ReviewsTabData => ({
  summary: { rating, count },
  reviews,
})

const cases: { name: string; props: Record<string, unknown>; data: ReviewsTabData | null }[] = [
  { name: 'no data', props: { label: 'Reviews' }, data: null },
  { name: 'no reviews', props: { label: 'Reviews' }, data: data([], 0, 0) },
  {
    name: 'defaults',
    props: { label: 'Reviews', heading: 'What customers say', position: 'right', showProduct: true },
    data: data([review({})]),
  },
  {
    name: 'left, no product, one review',
    props: { label: 'Rev <iews>', heading: 'Our "fans"', position: 'left', showProduct: false },
    data: data([review({ rating: 4, verified: false, title: '' })], 4, 1),
  },
  {
    name: 'photos, long text, store review, months',
    props: { label: 'Reviews', heading: 'H', position: 'weird', showProduct: 'yes' },
    data: data(
      [
        review({
          id: 'a',
          rating: 3,
          body: long,
          photos: ['https://cdn.example.com/a-1280.webp'],
          photoSets: ['https://cdn.example.com/a-640.webp 640w, https://cdn.example.com/a-1280.webp 1280w'],
          createdAt: '2026-01-31T23:59:59.000Z',
        }),
        review({ id: 'b', rating: 2, product: null, body: '', createdAt: '2025-12-01T00:00:00.000Z' }),
        review({ id: 'c', rating: 1, photos: ['https://cdn.example.com/c.jpg'], photoSets: [undefined] }),
      ],
      3.5,
      3,
    ),
  },
  { name: 'half stars summary', props: { label: 'R' }, data: data([review({})], 4.3, 7) },
  { name: 'odd summary', props: { label: 'R' }, data: data([review({})], 4.8, 21) },
]

writeFileSync(
  out,
  `${JSON.stringify(
    cases.map((c) => ({
      name: c.name,
      props: c.props,
      data: c.data,
      html: reviewsTabHtml(reviewsTabProps(c.props), c.data),
    })),
    null,
    1,
  )}\n`,
)
console.log('wrote', out)
