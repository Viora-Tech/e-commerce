/** SOURCE OF TRUTH: sized images on imported themes — WHAT: image_url and image_tag pick the right copy; HOW: pure filter tests with no database. */
import { describe, expect, it } from 'vitest'
import { LiquidDataCache } from './cache'
import { ImageDrop, type LiquidDataSource, type VideoDrop } from './drops'
import { imageTag, imageUrl, legacyImageUrl } from './filter-values'
import type { ShopifySetting } from './schema'
import { liquidSettingValue } from './settings-values'

const copy = (width: number) => ({ avif: `w${width}.avif`, webp: `w${width}.webp` })
const sized = (width: number | null = 2400) =>
  new ImageDrop({
    url: 'master.png',
    width,
    height: width,
    variants: { '640': copy(640), '320': copy(320), '1280': copy(1280) },
  })

describe('image_url on an imported theme', () => {
  it('picks the smallest copy that is wide enough', () => {
    expect(String(imageUrl(sized(), { width: 165 }))).toBe('w320.webp')
    expect(String(imageUrl(sized(), { width: 320 }))).toBe('w320.webp')
    expect(String(imageUrl(sized(), { width: 533 }))).toBe('w640.webp')
  })

  it('keeps the original past the largest copy, so a big image never goes soft', () => {
    expect(String(imageUrl(sized(), { width: 1500 }))).toBe('master.png')
  })

  it('uses the largest copy when the original is no bigger', () => {
    expect(String(imageUrl(sized(1280), { width: 1500 }))).toBe('w1280.webp')
  })

  it('falls back to the original without copies or without a width', () => {
    expect(String(imageUrl(new ImageDrop({ url: 'old.jpg' }), { width: 320 }))).toBe('old.jpg')
    expect(String(imageUrl(sized(), {}))).toBe('master.png')
    expect(String(imageUrl('plain.jpg', { width: 320 }))).toBe('plain.jpg')
  })

  it('gives the WebP copy of the same size when no width is asked', () => {
    expect(String(imageUrl(sized(1280), {}))).toBe('w1280.webp')
    expect(String(imageUrl(sized(1280), { height: 300 }))).toBe('master.png')
  })

  it('keeps the variant map out of a theme that prints the image as JSON', () => {
    expect(JSON.stringify(sized())).not.toContain('w320')
  })
})

describe('img_url (the legacy size strings) on an imported theme', () => {
  it('gives the copy for the asked width, as image_url does', () => {
    expect(legacyImageUrl(sized(), '600x', {})).toBe('w640.webp')
    expect(legacyImageUrl(sized(), 'x300', {})).toBe('w320.webp')
    expect(legacyImageUrl(sized(), '1000x1000', {})).toBe('w1280.webp')
    expect(legacyImageUrl(sized(), 'large', {})).toBe('w640.webp')
    expect(legacyImageUrl(sized(), '300x', { scale: 2 })).toBe('w640.webp')
  })

  it('keeps the original for master, no size, or a size past every copy', () => {
    expect(legacyImageUrl(sized(), 'master', {})).toBe('master.png')
    expect(legacyImageUrl(sized(), undefined, {})).toBe('master.png')
    expect(legacyImageUrl(sized(), '2048x', {})).toBe('master.png')
    expect(legacyImageUrl('plain.jpg', '600x', {})).toBe('plain.jpg')
  })
})

describe('image_tag on an imported theme', () => {
  it('writes a srcset when the theme says how wide the image shows', () => {
    const html = imageTag(imageUrl(sized(), { width: 640 }), { sizes: '50vw' })
    expect(html).toContain('src="w640.webp"')
    expect(html).toContain('srcset="w320.webp 320w, w640.webp 640w, w1280.webp 1280w"')
    expect(html).toContain('sizes="50vw"')
  })

  it('leaves srcset out without sizes, or when the theme turns it off', () => {
    expect(imageTag(imageUrl(sized(), { width: 320 }), {})).not.toContain('srcset')
    expect(imageTag(sized(), { sizes: '50vw', srcset: false })).not.toContain('srcset')
  })
})

describe('image settings saved without their sized copies', () => {
  const url = 'https://cdn.example/media/panel.png'
  const library = () => {
    const calls: string[][] = []
    const s = {
      images: async (urls: string[]) => {
        calls.push(urls)
        return new Map([
          [
            url,
            { url, width: 2400, height: 1200, variants: { '640': copy(640), '1280': copy(1280) } },
          ],
        ])
      },
    } as unknown as LiquidDataSource
    return { cache: new LiquidDataCache(s, []), calls }
  }
  const setting = { id: 'image', type: 'image_picker' } as ShopifySetting

  it('looks a bare URL up in Files, so image_url picks a small copy', async () => {
    const { cache, calls } = library()
    expect(String(imageUrl(liquidSettingValue(setting, url, cache, {}), { width: 900 }))).toBe(url)
    expect(cache.missing).toBe(true)
    await cache.fill()
    const image = liquidSettingValue(setting, url, cache, {})
    expect(String(imageUrl(image, { width: 900 }))).toBe('w1280.webp')
    expect(imageTag(imageUrl(image, { width: 900 }), { sizes: '45vw' })).toContain(
      'srcset="w640.webp 640w, w1280.webp 1280w"',
    )
    expect(calls).toEqual([[url]])
  })

  it('fills the copies of a saved image object that has none, keeping its alt', async () => {
    const { cache } = library()
    liquidSettingValue(setting, { url, alt: 'Mice' }, cache, {})
    await cache.fill()
    const image = liquidSettingValue(setting, { url, alt: 'Mice' }, cache, {})
    expect(String(imageUrl(image, { width: 500 }))).toBe('w640.webp')
    expect((image as ImageDrop).alt).toBe('Mice')
  })

  it("gives a video's poster its copies too", async () => {
    const { cache } = library()
    const video = { id: 'clip', type: 'video' } as ShopifySetting
    const saved = { url: 'https://cdn.example/media/clip.mp4', poster: { url } }
    const poster = () =>
      (liquidSettingValue(video, saved, cache, {}) as VideoDrop).preview_image as ImageDrop
    expect(poster().src).toBe(url)
    await cache.fill()
    expect(String(imageUrl(poster(), { width: 900 }))).toBe('w1280.webp')
  })

  it('never looks up a URL that is not on the web, nor one with copies already', () => {
    const { cache } = library()
    liquidSettingValue(setting, 'shopify://shop_images/a.png', cache, {})
    liquidSettingValue(setting, { url, variants: { '320': copy(320) } }, cache, {})
    expect(cache.missing).toBe(false)
  })
})
