/**
 * `<Picture>` (packages/blocks/src/components/picture.tsx) as a string, for our own sections on
 * plain pages. Null where it would draw something this port does not: the thumbhash blur behind an
 * eager picture, a phone picture, the hover-only source.
 */
import { esc } from '../main-product/html'

export type PictureImage = {
  url: string
  variants?: Record<string, { avif: string; webp: string }> | null | undefined
  thumbhash?: string | null | undefined
  width?: number | null | undefined
}

export type PictureOpts = {
  alt: string
  className?: string | undefined
  /** The `style` attribute as React writes it (`object-position:50% 20%`). */
  style?: string | undefined
  width?: number | undefined
  height?: number | undefined
  fill?: boolean | undefined
  placeholder?: boolean | undefined
  loading?: 'lazy' | 'eager' | undefined
  fetchPriority?: 'high' | undefined
  sizes?: string | undefined
}

const widthsOf = (variants: Record<string, unknown>) =>
  Object.keys(variants)
    .map(Number)
    .filter((w) => Number.isFinite(w))
    .sort((a, b) => a - b)

function srcSet(
  variants: Record<string, { avif: string; webp: string }>,
  format: 'avif' | 'webp',
  original: { url: string; width: number } | null,
) {
  const entries: string[] = []
  for (const w of widthsOf(variants)) {
    const entry = variants[String(w)]
    if (entry) entries.push(`${entry[format]} ${w}w`)
  }
  if (original) entries.push(`${original.url} ${original.width}w`)
  return entries.join(', ')
}

const attr = (name: string, value: string | number | undefined) =>
  value === undefined ? '' : ` ${name}="${esc(String(value))}"`

export function pictureHtml(image: PictureImage, o: PictureOpts): string | null {
  const loading = o.loading ?? 'lazy'
  if ((o.placeholder ?? true) && loading === 'eager' && image.thumbhash) return null
  const variants = image.variants
  const has = !!variants && Object.keys(variants).length > 0
  const img = (src: string) =>
    `<img${attr('class', o.className)}${attr('style', o.style)}${attr('src', src)}${attr('alt', o.alt)}${attr('width', o.width)}${attr('height', o.height)}${attr('loading', loading)}${attr('fetchpriority', o.fetchPriority)}${attr('sizes', o.sizes)}/>`
  if (!variants || !has) return img(image.url)
  const widths = widthsOf(variants)
  const widest = widths.at(-1)
  const original =
    image.width && image.width > (widest ?? 0) ? { url: image.url, width: image.width } : null
  const fallbackWebp = widest ? variants[String(widest)]?.webp : undefined
  return `<picture${o.fill ? ' style="display:contents"' : ''}><source type="image/avif" srcset="${esc(srcSet(variants, 'avif', original))}"${attr('sizes', o.sizes)}/><source type="image/webp" srcset="${esc(srcSet(variants, 'webp', original))}"${attr('sizes', o.sizes)}/>${img(original ? image.url : (fallbackWebp ?? image.url))}</picture>`
}
