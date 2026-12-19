import { describe, expect, it, vi } from 'vitest'
import {
  carrierVariant,
  type GalleryProduct,
  needsWebSignIn,
  PHOTO_MAX_BYTES,
  photoProblem,
  photoType,
} from '../src/lib/photo-rules'
import { type PhotoCalls, PhotoStopped, photoJob } from '../src/lib/photo-upload'
import { cleanCode, codeSpellings, nextScan, OPEN_GATE, seeCode } from '../src/lib/scan-code'

describe('a scanned code', () => {
  it('loses control characters and spaces around it, and nothing else', () => {
    expect(cleanCode(' 8901234567890\n')).toBe('8901234567890')
    expect(cleanCode('\u001dCLW-AQ BLK\u001d01')).toBe('CLW-AQ BLK01')
    expect(cleanCode(' \r\n')).toBeNull()
    expect(cleanCode('x'.repeat(100))).toHaveLength(100)
    expect(cleanCode('x'.repeat(101))).toBeNull()
  })

  it('is also tried as the other way to write a UPC', () => {
    expect(codeSpellings('0012345678905')).toEqual(['0012345678905', '012345678905'])
    expect(codeSpellings('012345678905')).toEqual(['012345678905', '0012345678905'])
    expect(codeSpellings('8901234567890')).toEqual(['8901234567890'])
    expect(codeSpellings('CLW-AQ-01')).toEqual(['CLW-AQ-01'])
  })
})

describe('one read per code', () => {
  const first = seeCode(OPEN_GATE, 'A', 1000)

  it('reads once, and nothing else while the result is open', () => {
    expect(first.read).toBe(true)
    expect(seeCode(first.gate, 'A', 60_000).read).toBe(false)
    expect(seeCode(first.gate, 'B', 1100).read).toBe(false)
  })

  it('does not read the label still in view again, however long it stays', () => {
    let gate = nextScan(seeCode(first.gate, 'A', 5000).gate)
    for (let now = 5500; now < 20_000; now += 500) {
      const seen = seeCode(gate, 'A', now)
      expect(seen.read).toBe(false)
      gate = seen.gate
    }
    expect(seeCode(gate, 'B', 20_000).read).toBe(true)
    expect(seeCode(gate, 'A', 22_000).read).toBe(true)
  })

  it('reads the same label at once when asked to scan again', () => {
    expect(seeCode(OPEN_GATE, 'A', 1001).read).toBe(true)
  })
})

describe('the picked photo', () => {
  const bytes = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)))

  it('is known by its bytes, and HEIC is not taken', () => {
    expect(photoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(photoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('image/png')
    expect(photoType(bytes('RIFF1234WEBP'))).toBe('image/webp')
    expect(photoType(bytes('RIFF1234WAVE'))).toBeNull()
    expect(photoType(bytes('\0\0\0 ftypavif'))).toBe('image/avif')
    expect(photoType(bytes('\0\0\0 ftypheic'))).toBeNull()
    expect(photoType(new Uint8Array())).toBeNull()
  })

  it('is refused before sending when too big, empty or of the wrong kind', () => {
    expect(photoProblem('image/jpeg', PHOTO_MAX_BYTES)).toBeNull()
    expect(photoProblem('image/jpeg', PHOTO_MAX_BYTES + 1)).toBe('size')
    expect(photoProblem('image/jpeg', 0)).toBe('type')
    expect(photoProblem(null, 10)).toBe('type')
  })

  it('goes through a variant that keeps its main photo', () => {
    const v = (id: string, ...mediaIds: string[]) => ({ id, mediaIds })
    const product = { images: [], variants: [v('a'), v('b', 'x')] }
    expect(carrierVariant(product, 'new')?.id).toBe('b')
    expect(carrierVariant({ images: [], variants: [v('a', 'new'), v('b', 'x')] }, 'new')?.id).toBe(
      'a',
    )
    expect(carrierVariant({ images: [], variants: [] }, 'new')).toBeUndefined()
  })
})

/** A small server: what is on the product, and calls that can lose their answer. */
function server(uploadUrl = 'https://bucket.example/stores/s/media/m?sig=1') {
  const product: GalleryProduct = {
    images: [{ id: 'p1' }, { id: 'p2' }],
    variants: [{ id: 'v1', mediaIds: ['p2'] }],
  }
  let files = 0
  const stored = new Set<string>()
  const calls = {
    presign: vi.fn(async () => {
      files += 1
      return { mediaId: `new${files}`, upload: { url: uploadUrl, headers: {} } }
    }),
    send: vi.fn(async (_: unknown, onProgress: (part: number) => void) => onProgress(0.5)),
    confirm: vi.fn(async (id: string) => void stored.add(id)),
    isConfirmed: vi.fn(async (id: string) => stored.has(id)),
    readProduct: vi.fn(async () => structuredClone(product)),
    setVariantImages: vi.fn(async (_: string, ids: string[]) => {
      for (const id of ids) {
        if (!product.images.some((i) => i.id === id)) product.images.push({ id })
      }
      product.variants = [{ id: 'v1', mediaIds: ids }]
    }),
  } satisfies PhotoCalls
  return { product, calls, gallery: () => product.images.map((i) => i.id) }
}

/** The server does it, but the phone never hears. */
function loseAnswer(fn: ReturnType<typeof server>['calls']['setVariantImages' | 'confirm']) {
  const real = fn.getMockImplementation() as (...args: unknown[]) => Promise<void>
  fn.mockImplementationOnce(async (...args: unknown[]) => {
    await real(...args)
    throw new TypeError('Network request failed')
  })
}

describe('adding a photo', () => {
  const none = () => undefined

  it('puts it last and leaves the variant its own photos', async () => {
    const s = server()
    const seen: number[] = []
    await photoJob(s.calls).run((part) => seen.push(part))
    expect(s.gallery()).toEqual(['p1', 'p2', 'new1'])
    expect(s.product.variants[0]?.mediaIds).toEqual(['p2'])
    expect(seen).toEqual([0.5, 1])
  })

  it('sends the file again after a failed upload, and adds it once', async () => {
    const s = server()
    s.calls.send.mockRejectedValueOnce(new Error('network error'))
    const job = photoJob(s.calls)
    await expect(job.run(none)).rejects.toThrow()
    expect(s.gallery()).toEqual(['p1', 'p2'])
    await job.run(none)
    expect(s.gallery()).toEqual(['p1', 'p2', 'new2'])
  })

  it('does not confirm or send twice when the confirm answer was lost', async () => {
    const s = server()
    loseAnswer(s.calls.confirm)
    const job = photoJob(s.calls)
    await expect(job.run(none)).rejects.toThrow()
    await job.run(none)
    expect(s.calls.send).toHaveBeenCalledTimes(1)
    expect(s.calls.confirm).toHaveBeenCalledTimes(1)
    expect(s.gallery()).toEqual(['p1', 'p2', 'new1'])
  })

  it('sends the file again when the server refused the stored one', async () => {
    const s = server()
    const refused = Object.assign(new Error('missing'), { code: 'BAD_REQUEST', status: 400 })
    s.calls.confirm.mockRejectedValueOnce(refused)
    const job = photoJob(s.calls)
    await expect(job.run(none)).rejects.toThrow('missing')
    await job.run(none)
    expect(s.calls.send).toHaveBeenCalledTimes(2)
    expect(s.gallery()).toEqual(['p1', 'p2', 'new2'])
  })

  it('adds it once and still tidies the variant when the last answer was lost', async () => {
    const s = server()
    loseAnswer(s.calls.setVariantImages)
    const job = photoJob(s.calls)
    await expect(job.run(none)).rejects.toThrow()
    expect(s.product.variants[0]?.mediaIds).toEqual(['p2', 'new1'])
    await job.run(none)
    expect(s.gallery()).toEqual(['p1', 'p2', 'new1'])
    expect(s.product.variants[0]?.mediaIds).toEqual(['p2'])
  })

  it('stops before sending when the store keeps files on the server itself', async () => {
    const local = 'http://192.168.1.4:3200/api/uploads?key=stores%2Fs'
    expect(needsWebSignIn(local)).toBe(true)
    expect(needsWebSignIn('https://b.example/stores/s/api/uploads?x=1')).toBe(false)
    const s = server(local)
    await expect(photoJob(s.calls).run(none)).rejects.toBeInstanceOf(PhotoStopped)
    expect(s.calls.send).not.toHaveBeenCalled()
  })
})
