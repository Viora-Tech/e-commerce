import { describe, expect, it } from 'vitest'
import {
  CLAIM_PHOTO_MAX_BYTES,
  CLAIM_VIDEO_MAX_BYTES,
  checkClaimFile,
  claimGaps,
  claimLink,
  cleanClaimLinks,
  fileSizeLabel,
} from './claim-file-rules'

const MB = 1024 * 1024

describe('claim file limits', () => {
  it('takes a photo up to 2 MB and refuses a bigger one', () => {
    expect(CLAIM_PHOTO_MAX_BYTES).toBe(2 * MB)
    expect(checkClaimFile({ type: 'image/jpeg', size: 2 * MB })).toEqual({
      ok: true,
      video: false,
      ext: 'jpg',
    })
    expect(checkClaimFile({ type: 'image/png', size: 2 * MB + 1 })).toEqual({
      ok: false,
      error: 'photoSize',
    })
  })

  it('takes a video up to 10 MB and refuses a bigger one', () => {
    expect(CLAIM_VIDEO_MAX_BYTES).toBe(10 * MB)
    expect(checkClaimFile({ type: 'video/mp4', size: 10 * MB }).ok).toBe(true)
    expect(checkClaimFile({ type: 'video/quicktime', size: 10 * MB + 1 })).toEqual({
      ok: false,
      error: 'videoSize',
    })
  })

  it('refuses an empty file and other types', () => {
    expect(checkClaimFile({ type: 'image/jpeg', size: 0 }).ok).toBe(false)
    expect(checkClaimFile({ type: 'application/pdf', size: 10 })).toEqual({
      ok: false,
      error: 'photoType',
    })
  })

  it('says a size the way a shopper reads it', () => {
    expect(fileSizeLabel(4.24 * MB)).toBe('4.2 MB')
    expect(fileSizeLabel(23.6 * MB)).toBe('24 MB')
    expect(fileSizeLabel(20 * 1024)).toBe('20 KB')
  })
})

describe('claim links', () => {
  it('keeps http and https links only', () => {
    expect(claimLink('  https://drive.google.com/file/d/abc/view ')).toBe(
      'https://drive.google.com/file/d/abc/view',
    )
    expect(claimLink('http://youtu.be/xyz')).toBe('http://youtu.be/xyz')
    expect(claimLink('javascript:alert(1)')).toBeNull()
    expect(claimLink('ftp://files.example.com/a')).toBeNull()
    expect(claimLink('drive.google.com/abc')).toBeNull()
    expect(claimLink('https://localhost/a')).toBeNull()
    expect(claimLink(`https://a.com/${'x'.repeat(600)}`)).toBeNull()
  })

  it('keeps at most three, without repeats', () => {
    expect(
      cleanClaimLinks([
        'https://a.com/1',
        'nope',
        'https://a.com/1',
        'https://a.com/2',
        'https://a.com/3',
        'https://a.com/4',
      ]),
    ).toEqual(['https://a.com/1', 'https://a.com/2', 'https://a.com/3'])
    expect(cleanClaimLinks(undefined)).toEqual([])
  })
})

describe('claimGaps', () => {
  const full = {
    lineId: 'l1',
    problem: 'dead',
    note: 'Stopped turning on yesterday.',
    askSerial: true,
    serial: 'SN1',
    photos: 1,
    video: true,
    links: 0,
    proof: { photos: true, video: true },
  }

  it('finds nothing missing on a full claim', () => {
    expect(claimGaps(full)).toEqual([])
  })

  it('lists every empty part in form order', () => {
    expect(
      claimGaps({
        ...full,
        lineId: null,
        problem: null,
        note: ' short ',
        serial: ' ',
        photos: 0,
        video: false,
      }),
    ).toEqual(['item', 'problem', 'note', 'media', 'serial'])
  })

  it('asks for the serial only when the store does', () => {
    expect(claimGaps({ ...full, askSerial: false, serial: '' })).toEqual([])
  })

  it('follows the store proof rules, and a link counts as proof', () => {
    expect(claimGaps({ ...full, video: false })).toEqual(['media'])
    expect(claimGaps({ ...full, video: false, links: 1 })).toEqual([])
    expect(
      claimGaps({ ...full, photos: 0, video: false, proof: { photos: false, video: false } }),
    ).toEqual([])
  })
})
