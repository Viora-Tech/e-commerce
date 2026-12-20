/**
 * Serial number stickers: which sizes and papers there are, how many fit on a page, and where the
 * bars go. Pure maths, shared by the admin's preview and the PDF, so both show the same sticker.
 *
 * Everything is in printer dots. Label printers here are 203 dpi: 8 dots to a millimetre. Bars and
 * stickers start and end on a whole dot, so a thermal printer never blurs or drops a thin bar.
 */
import { code128Widths } from '../barcode'

export const DOTS_PER_MM = 8

export const STICKER_SIZES = ['40x20', '50x25', '75x50'] as const
export type StickerSize = (typeof STICKER_SIZES)[number]

/** `label`: many on a 4 x 6 in label; `roll`: one a page at its own size; `a4`: a grid on A4. */
export const STICKER_PAPERS = ['label', 'roll', 'a4'] as const
export type StickerPaper = (typeof STICKER_PAPERS)[number]

export const DEFAULT_STICKER_SIZE: StickerSize = '50x25'
export const DEFAULT_STICKER_PAPER: StickerPaper = 'label'

export const stickerSizeOf = (v: string | null | undefined): StickerSize =>
  STICKER_SIZES.find((s) => s === v) ?? DEFAULT_STICKER_SIZE
export const stickerPaperOf = (v: string | null | undefined): StickerPaper =>
  STICKER_PAPERS.find((p) => p === v) ?? DEFAULT_STICKER_PAPER

/** One sticker, in dots: the name line, the bars and the number line, centred as one block. */
type Face = {
  width: number
  height: number
  /** Letter height, and the line it sits in. */
  name: { size: number; line: number }
  bars: number
  number: { size: number; line: number }
  gap: number
}

export const STICKER_FACE: Record<StickerSize, Face> = {
  '40x20': {
    width: 320,
    height: 160,
    name: { size: 18, line: 25 },
    bars: 70,
    number: { size: 21, line: 26 },
    gap: 5,
  },
  '50x25': {
    width: 400,
    height: 200,
    name: { size: 21, line: 29 },
    bars: 88,
    number: { size: 24, line: 30 },
    gap: 6,
  },
  '75x50': {
    width: 600,
    height: 400,
    name: { size: 34, line: 48 },
    bars: 190,
    number: { size: 38, line: 48 },
    gap: 12,
  },
}

/** White kept left and right of the text, in dots. */
export const STICKER_PAD = 12

/** Top of the name, the bars and the number on a sticker, in dots. */
export function stickerRows(size: StickerSize): { name: number; bars: number; number: number } {
  const f = STICKER_FACE[size]
  const block = f.name.line + f.gap + f.bars + f.gap + f.number.line
  const name = Math.floor((f.height - block) / 2)
  const bars = name + f.name.line + f.gap
  return { name, bars, number: bars + f.bars + f.gap }
}

/** The shortest part of the product's name worth printing. */
const TITLE_MIN = 6

/**
 * "Veil · Black", on one line. A long name loses the end of the product, never the variant, which
 * is what tells two boxes apart.
 */
export function stickerName(title: string, variantTitle: string | null, size: StickerSize): string {
  const face = STICKER_FACE[size]
  // A letter is a little over half as wide as it is high.
  const room = Math.floor((face.width - 2 * STICKER_PAD) / (face.name.size * 0.58))
  const variant =
    variantTitle && !/^default( title)?$/i.test(variantTitle.trim()) ? variantTitle : ''
  const cut = (text: string, max: number) =>
    [...text].length <= max
      ? text
      : `${[...text]
          .slice(0, max - 1)
          .join('')
          .trimEnd()}…`
  if (!variant) return cut(title, room)
  const left = Math.max(TITLE_MIN, room - [...variant].length - 3)
  return cut(`${cut(title, left)} · ${variant}`, room)
}

/** Letter height of the number, smaller for a long one so it stays on the sticker. */
export const stickerNumberSize = (serial: string, size: StickerSize): number =>
  Math.floor(STICKER_FACE[size].number.size * Math.min(1, 14 / serial.length))

/** A bar is 2 to 4 dots wide; thinner than 2 does not print or scan well. */
const MODULE_MIN = 2
const MODULE_MAX = 4
/** White on each side of the bars, in bar widths (the Code 128 standard). */
const QUIET = 10

export type StickerBars = {
  /** Dots in the thinnest bar. */
  module: number
  /** Each black bar, in dots from the sticker's left edge. */
  bars: { x: number; width: number }[]
}

/** The barcode of a number on a sticker; null when it does not fit at 2 dots a bar. */
export function stickerBars(serial: string, size: StickerSize): StickerBars | null {
  const widths = code128Widths(serial, { short: true })
  const modules = widths.reduce((a, w) => a + w, 0)
  const room = STICKER_FACE[size].width
  const module = Math.min(MODULE_MAX, Math.floor(room / (modules + 2 * QUIET)))
  if (module < MODULE_MIN) return null
  let x = Math.floor((room - modules * module) / 2)
  const bars = widths.flatMap((w, i) => {
    const at = x
    x += w * module
    return i % 2 === 0 ? [{ x: at, width: w * module }] : []
  })
  return { module, bars }
}

/** Bars as one SVG path, moved to `left`, `top`. */
export const barsPath = (bars: StickerBars['bars'], left: number, top: number, height: number) =>
  bars.map((b) => `M${left + b.x} ${top}h${b.width}v${height}h-${b.width}z`).join('')

/** The longest prefix of letters that fits a size, before a 5-digit number. */
export function stickerPrefixMax(size: StickerSize): number {
  let n = 0
  while (stickerBars(`${'A'.repeat(n + 1)}00001`, size)) n += 1
  return n
}

/** Page sizes in millimetres; `edge` is what an office printer cannot print on. */
const PAGES = {
  label: { width: 101.6, height: 152.4, edge: 0 },
  a4: { width: 210, height: 297, edge: 5 },
} as const

export type StickerGrid = {
  /** The page in millimetres. */
  page: { width: number; height: number }
  columns: number
  rows: number
  perPage: number
  /** Where the first sticker starts, in whole dots. */
  left: number
  top: number
}

/** How many stickers of a size fit on a page, centred on it. */
export function stickerGrid(size: StickerSize, paper: StickerPaper): StickerGrid {
  const f = STICKER_FACE[size]
  if (paper === 'roll') {
    const page = { width: f.width / DOTS_PER_MM, height: f.height / DOTS_PER_MM }
    return { page, columns: 1, rows: 1, perPage: 1, left: 0, top: 0 }
  }
  const { width, height, edge } = PAGES[paper]
  const howMany = (mm: number, dots: number) => Math.floor(((mm - 2 * edge) * DOTS_PER_MM) / dots)
  const columns = howMany(width, f.width)
  const rows = howMany(height, f.height)
  const start = (mm: number, dots: number) => Math.floor((mm * DOTS_PER_MM - dots) / 2)
  return {
    page: { width, height },
    columns,
    rows,
    perPage: columns * rows,
    left: start(width, columns * f.width),
    top: start(height, rows * f.height),
  }
}

export const stickerPages = (count: number, size: StickerSize, paper: StickerPaper): number =>
  Math.ceil(count / stickerGrid(size, paper).perPage)
