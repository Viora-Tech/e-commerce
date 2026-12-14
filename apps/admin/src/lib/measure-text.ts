/**
 * The width a short UI text takes, in rem, measured with a canvas in the page's own font, so
 * the editor's compact rows can decide whether a label or a segmented control fits beside its
 * neighbour without counting characters. Outside a browser (tests, the server) or where canvas
 * is missing it falls back to a generous per-character estimate. Results are cached.
 */

type Font = { sizeRem: number; weight: 400 | 500 | 600 }

const cache = new Map<string, number>()
let context: CanvasRenderingContext2D | null | undefined

/** A generous fallback: one character is about 0.55 of the font size. */
const estimate = (text: string, font: Font) => text.length * font.sizeRem * 0.55

function canvasContext(): CanvasRenderingContext2D | null {
  if (context !== undefined) return context
  try {
    // jsdom has no canvas (it logs "not implemented"): tests use the estimate.
    const headless = typeof navigator === 'undefined' || navigator.userAgent.includes('jsdom')
    context =
      typeof document === 'undefined' || headless
        ? null
        : document.createElement('canvas').getContext('2d')
  } catch {
    context = null
  }
  return context
}

/** The text's width in rem at the given size and weight, in the body's font family. */
export function textWidthRem(text: string, font: Font): number {
  const key = `${font.sizeRem}/${font.weight}/${text}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const ctx = canvasContext()
  let width = estimate(text, font)
  if (ctx && typeof window !== 'undefined') {
    const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    const family = getComputedStyle(document.body).fontFamily || 'sans-serif'
    ctx.font = `${font.weight} ${font.sizeRem * root}px ${family}`
    const measured = ctx.measureText(text).width
    if (measured > 0) width = measured / root
  }
  cache.set(key, width)
  return width
}
