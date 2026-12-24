import 'server-only'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { recapImage } from './recap-format'

/*
 * What a share card picture needs beyond its words: a heavy font and the product photo, each
 * fetched once per request. Both are optional; the card still draws without them.
 */

type CardFont = { name: string; data: ArrayBuffer; weight: 400 | 700; style: 'normal' }

/** The invoice package's vendored Inter (SIL OFL), read from disk; Next runs from apps/storefront. */
const FONT_DIRS = [
  process.env.INVOICE_FONTS_DIR,
  join(process.cwd(), '..', '..', 'packages', 'invoices', 'fonts'),
  join(process.cwd(), 'packages', 'invoices', 'fonts'),
]

let fonts: Promise<CardFont[]> | null = null

async function readFonts(): Promise<CardFont[]> {
  const dir = FONT_DIRS.find((d) => d && existsSync(join(d, 'inter', 'Inter-Bold.ttf')))
  if (!dir) return []
  const [regular, bold] = await Promise.all([
    readFile(join(dir, 'inter', 'Inter-Medium.ttf')),
    readFile(join(dir, 'inter', 'Inter-Bold.ttf')),
  ])
  const buf = (b: Buffer) =>
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  return [
    { name: 'Inter', data: buf(regular), weight: 400, style: 'normal' },
    { name: 'Inter', data: buf(bold), weight: 700, style: 'normal' },
  ]
}

/** The card's fonts; empty when the files are not on this server (the default face draws). */
export function cardFonts(): Promise<CardFont[]> {
  fonts ??= readFonts().catch(() => [])
  return fonts
}

const PHOTO_TYPES = new Set(['image/png', 'image/jpeg'])
const MAX_PHOTO_BYTES = 4 * 1024 * 1024

/**
 * A product photo as a data URL the card can draw. Only PNG and JPEG (what the drawing library
 * reads), at most 4 MB, given 4 seconds; anything else and the card goes without it.
 */
export async function cardPhoto(url: string | null): Promise<string | null> {
  if (!url || !/^https?:\/\//.test(url)) return null
  try {
    const res = await fetch(recapImage(url), {
      signal: AbortSignal.timeout(4000),
      headers: { accept: 'image/png,image/jpeg' },
    })
    const type = (res.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? ''
    if (!res.ok || !PHOTO_TYPES.has(type)) return null
    const bytes = await res.arrayBuffer()
    if (bytes.byteLength > MAX_PHOTO_BYTES) return null
    return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`
  } catch {
    return null
  }
}
