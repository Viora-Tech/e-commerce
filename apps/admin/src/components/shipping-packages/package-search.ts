/** Packages list search: by name, type or size, so "64x64", "64 * 64" and "64 × 64" are the same. */
import type { SavedPackage } from './package-form'

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/(\d)\s*[x×*]\s*(?=\d|$)/g, '$1×')
    .replace(/\s+/g, ' ')
    .trim()

/** Does `saved` match what was typed? `kind` is its type in the member's language. */
export function packageMatches(saved: SavedPackage, kind: string, query: string): boolean {
  const needle = plain(query)
  if (!needle) return true
  const size = `${saved.lengthCm}×${saved.widthCm}×${saved.heightCm}`
  return [saved.name, kind, size].some((text) => plain(text).includes(needle))
}
