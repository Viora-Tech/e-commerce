import { describe, expect, it } from 'vitest'
import { sectionSamplesContent as words } from '@/data/section-samples'
import { sampleCatalog, withSampleContent } from './section-samples'

const ORIGIN = 'http://admin.test'

describe('withSampleContent', () => {
  it('fills empty pictures, words and product picks, keeping what is set', () => {
    const filled = withSampleContent(
      {
        heading: '',
        body: '<p></p>',
        slides: [
          { heading: 'Kept', image: { url: '', alt: '' }, cta: { label: '', href: '/x' } },
          { heading: '', image: { url: '/mine.jpg', alt: 'Mine' } },
        ],
        productHandle: '',
        logo: '',
        padding: 4,
        align: '',
      },
      words,
      ORIGIN,
    )
    expect(filled.heading).toBe(words.heading)
    expect(filled.body).toBe(words.body)
    expect(filled.slides[0]?.heading).toBe('Kept')
    expect(filled.slides[0]?.image.url).toBe(`${ORIGIN}/section-samples/photo-1.svg`)
    expect(filled.slides[0]?.cta).toEqual({ label: words.button, href: '/x' })
    expect(filled.slides[1]?.heading).toBe(words.heading)
    expect(filled.slides[1]?.image).toEqual({ url: '/mine.jpg', alt: 'Mine' })
    expect(filled.productHandle).toBe('sample-0')
    expect(filled.logo).toBe(`${ORIGIN}/section-samples/logo.svg`)
    expect(filled.padding).toBe(4)
    expect(filled.align).toBe('')
  })
})

describe('sampleCatalog', () => {
  it('names products and collections from the copy, with bundled pictures', () => {
    const { products, collections } = sampleCatalog(words, ORIGIN)
    expect(products.map((p) => p.title)).toEqual(words.products)
    expect(products[0]?.images[0]?.url).toBe(`${ORIGIN}/section-samples/product-1.svg`)
    expect(collections[0]?.title).toBe(words.collections[0])
  })
})
