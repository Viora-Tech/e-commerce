import { beforeEach, describe, expect, it, vi } from 'vitest'

const storeShareImages = vi.fn()
vi.mock('./share-image', () => ({ storeShareImages }))

const { pageShare } = await import('./page-share')

const words = { title: 'Collections', description: 'Every collection at Waimers.' }
const siteName = 'Waimers'

describe('pageShare', () => {
  beforeEach(() => storeShareImages.mockResolvedValue([{ url: 'logo.png', alt: 'Waimers' }]))

  it('gives the link preview the page own words, not the home page ones', async () => {
    const meta = await pageShare('s1', { ...words, siteName, url: '/collections' })
    const images = [{ url: 'logo.png', alt: 'Waimers' }]
    expect(meta).toMatchObject(words)
    expect(meta.alternates).toEqual({ canonical: '/collections' })
    expect(meta.openGraph).toEqual({
      type: 'website',
      siteName,
      url: '/collections',
      ...words,
      images,
    })
    expect(meta.twitter).toEqual({ card: 'summary_large_image', ...words, images })
  })

  it('leaves the address out when there is none, and takes the small card without a picture', async () => {
    storeShareImages.mockResolvedValue(undefined)
    const meta = await pageShare('s1', { ...words, siteName })
    expect(meta).not.toHaveProperty('alternates')
    expect(meta.openGraph).not.toHaveProperty('url')
    expect(meta.twitter).toMatchObject({ card: 'summary' })
  })
})
