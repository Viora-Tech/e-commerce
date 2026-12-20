/** SOURCE OF TRUTH: tests for serial stickers: how many fit, bars on whole dots, the PDF's pages */
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { code128Values, code128Widths } from '../src/barcode'
import {
  DOTS_PER_MM,
  STICKER_FACE,
  STICKER_PAPERS,
  STICKER_SIZES,
  type StickerSize,
  stickerBars,
  stickerGrid,
  stickerName,
  stickerPages,
  stickerPrefixMax,
  stickerRows,
} from '../src/stickers/layout'
import { renderStickersToBuffer, StickerTooSmallError } from '../src/stickers/sticker-pdf'

const numbers = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${String(i + 1).padStart(5, '0')}`)

/** Dots of one sticker row as a printer sets them: true is black. */
function dots(serial: string, size: StickerSize): boolean[] {
  const row = Array.from({ length: STICKER_FACE[size].width }, () => false)
  for (const b of stickerBars(serial, size)?.bars ?? []) row.fill(true, b.x, b.x + b.width)
  return row
}

/** Runs of equal dots: [black, length]. */
const runs = (row: boolean[]) =>
  row.reduce<[boolean, number][]>((out, dot) => {
    const last = out.at(-1)
    if (last?.[0] === dot) last[1] += 1
    else out.push([dot, 1])
    return out
  }, [])

describe('the barcode', () => {
  it('is Code 128 by the standard: start B, five letters, a digit, pairs, check, stop', () => {
    // ISO/IEC 15417: B holds a letter at its ASCII code less 32, code C is 99; check = sum mod 103.
    expect(code128Values('VEIL-00001', { short: true })).toEqual([
      104, 54, 37, 41, 44, 13, 16, 99, 0, 1, 55,
    ])
    // Documents keep the bars they always had.
    expect(code128Values('VEIL-00001')).toEqual([104, 54, 37, 41, 44, 13, 16, 16, 16, 16, 17, 10])
    expect(code128Widths('VEIL-00001', { short: true }).slice(0, 12).join('')).toBe('211214311123')
    expect(code128Widths('VEIL-00001', { short: true }).slice(-7).join('')).toBe('2331112')
  })

  it('reads back from the printed dots, on every size and number length', () => {
    for (const size of STICKER_SIZES) {
      const longest = 'W'.repeat(Math.min(12, stickerPrefixMax(size)))
      for (const serial of ['VEIL-00001', 'A00009', 'K-123456', `${longest}00001`]) {
        const { module } = stickerBars(serial, size) ?? { module: 0 }
        expect(module, `${serial} on ${size}`).toBeGreaterThanOrEqual(2)
        const [left, ...rest] = runs(dots(serial, size))
        const right = rest.pop()
        // White on both sides, at least ten times the thinnest bar.
        expect(left?.[0]).toBe(false)
        expect(left?.[1]).toBeGreaterThanOrEqual(10 * module)
        expect(right?.[1]).toBeGreaterThanOrEqual(10 * module)
        expect(rest.map(([, n]) => n / module)).toEqual(code128Widths(serial, { short: true }))
      }
    }
  })

  it('says no when a number is too long for the sticker', () => {
    expect(STICKER_SIZES.map(stickerPrefixMax)).toEqual([5, 9, 18])
    expect(stickerBars('VEIL-00001', '40x20')).not.toBeNull()
    expect(stickerBars('VEILB-00001', '40x20')).toBeNull()
  })
})

describe('the page', () => {
  it('holds as many as fit, on whole dots and inside the paper', () => {
    const perPage = Object.fromEntries(
      STICKER_SIZES.map((s) => [s, STICKER_PAPERS.map((p) => stickerGrid(s, p).perPage)]),
    )
    expect(perPage).toEqual({ '40x20': [14, 1, 70], '50x25': [12, 1, 44], '75x50': [3, 1, 10] })
    for (const size of STICKER_SIZES) {
      for (const paper of STICKER_PAPERS) {
        const g = stickerGrid(size, paper)
        const face = STICKER_FACE[size]
        expect(Number.isInteger(g.left) && Number.isInteger(g.top)).toBe(true)
        expect(g.left + g.columns * face.width).toBeLessThanOrEqual(g.page.width * DOTS_PER_MM)
        expect(g.top + g.rows * face.height).toBeLessThanOrEqual(g.page.height * DOTS_PER_MM)
        if (paper === 'a4') expect(Math.min(g.left, g.top)).toBeGreaterThanOrEqual(5 * DOTS_PER_MM)
      }
      const rows = stickerRows(size)
      const face = STICKER_FACE[size]
      expect(rows.name).toBeGreaterThan(0)
      expect(rows.number + face.number.line).toBeLessThan(face.height)
    }
    expect(stickerPages(20, '50x25', 'label')).toBe(2)
    expect(stickerPages(12, '50x25', 'label')).toBe(1)
    expect(stickerPages(20, '50x25', 'roll')).toBe(20)
  })

  it('keeps the variant when a name is too long', () => {
    expect(stickerName('Veil', 'Black', '50x25')).toBe('Veil · Black')
    expect(stickerName('Veil', 'Default', '50x25')).toBe('Veil')
    const long = stickerName('Wooting 80HE analog gaming keyboard', 'Frost White', '50x25')
    expect(long).toMatch(/^Wooting .*… · Frost White$/)
    expect(long.length).toBeLessThanOrEqual(30)
  })
})

describe('the PDF', () => {
  const MM = 72 / 25.4
  it.each([
    ['label', 2, 101.6, 152.4],
    ['roll', 20, 50, 25],
    ['a4', 1, 210, 297],
  ] as const)('%s: no blank pages, at its real size', async (paper, pages, width, height) => {
    const bytes = await renderStickersToBuffer({
      name: 'Veil · Black',
      serials: numbers('VEIL-', 20),
      size: '50x25',
      paper,
    })
    const pdf = await PDFDocument.load(bytes)
    expect(pdf.getPageCount()).toBe(pages)
    const page = pdf.getPage(0).getSize()
    expect(page.width / MM).toBeCloseTo(width, 2)
    expect(page.height / MM).toBeCloseTo(height, 2)
    expect(pdf.catalog.getViewerPreferences()?.getPrintScaling()).toBe('None')
  })

  it('refuses a number that would not scan', async () => {
    await expect(
      renderStickersToBuffer({
        name: 'x',
        serials: ['LONGPREFIX00001'],
        size: '40x20',
        paper: 'roll',
      }),
    ).rejects.toBeInstanceOf(StickerTooSmallError)
  })
})
