import 'server-only'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/*
 * The share card's font: the invoice package's vendored Geist (SIL OFL), the recap page's own
 * face, read once from disk. Optional: without the files the card draws in the default face.
 */

type CardFont = { name: string; data: ArrayBuffer; weight: 400 | 600; style: 'normal' }

/** Next runs from apps/storefront; the files live in packages/invoices/fonts. */
const FONT_DIRS = [
  process.env.INVOICE_FONTS_DIR,
  join(process.cwd(), '..', '..', 'packages', 'invoices', 'fonts'),
  join(process.cwd(), 'packages', 'invoices', 'fonts'),
]

let fonts: Promise<CardFont[]> | null = null

async function readFonts(): Promise<CardFont[]> {
  const dir = FONT_DIRS.find((d) => d && existsSync(join(d, 'geist', 'Geist-SemiBold.ttf')))
  if (!dir) return []
  const [regular, semibold] = await Promise.all([
    readFile(join(dir, 'geist', 'Geist-Regular.ttf')),
    readFile(join(dir, 'geist', 'Geist-SemiBold.ttf')),
  ])
  const buf = (b: Buffer) =>
    b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  return [
    { name: 'Geist', data: buf(regular), weight: 400, style: 'normal' },
    { name: 'Geist', data: buf(semibold), weight: 600, style: 'normal' },
  ]
}

/** The card's fonts; empty when the files are not on this server (the default face draws). */
export function cardFonts(): Promise<CardFont[]> {
  fonts ??= readFonts().catch(() => [])
  return fonts
}
