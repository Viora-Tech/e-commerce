/** The longest code `inventory.findByCode` takes. */
const CODE_MAX = 100

/**
 * What the camera read, ready to look up: no control characters (Code 128 labels can carry
 * separators that no one typed into the product) and no space around it. Null when nothing is
 * left, or when it is far too long to be a barcode or SKU (a QR code holding a page of text).
 */
export function cleanCode(read: string): string | null {
  const code = [...read]
    .filter((ch) => ch >= ' ' && ch !== '\u007f')
    .join('')
    .trim()
  return code.length > 0 && code.length <= CODE_MAX ? code : null
}

/**
 * The ways one barcode may be saved on a product, the code itself first. A UPC-A number (12
 * digits) and the EAN-13 with a 0 in front are the same barcode: iPhones read it with the 0,
 * Android phones without.
 */
export function codeSpellings(code: string): string[] {
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)]
  if (/^\d{12}$/.test(code)) return [code, `0${code}`]
  return [code]
}

/**
 * EAN and UPC, the shop barcode of a product: every box of it carries the same one, so it is never
 * a unit's serial. By the kind the camera reports (iPhones may say `org.gs1.EAN-13`).
 */
export const isShopBarcode = (kind: string): boolean => /ean|upc/i.test(kind)

/**
 * Lets one code through once. The camera reports the same label many times a second, so a code is
 * read again only after it has been out of view; while a result is open (`held`) nothing is read.
 */
export type ScanGate = { code: string | null; seenAt: number; held: boolean }

export const OPEN_GATE: ScanGate = { code: null, seenAt: 0, held: false }

/** Out of view for this long, and the same label may be read again. */
const GONE_MS = 1500

/** The camera sees `code` now: the gate after it, and whether to look it up. */
export function seeCode(
  gate: ScanGate,
  code: string,
  now: number,
): { gate: ScanGate; read: boolean } {
  const same = code === gate.code
  if (same && (gate.held || now - gate.seenAt < GONE_MS)) {
    return { gate: { ...gate, seenAt: now }, read: false }
  }
  if (gate.held) return { gate, read: false }
  return { gate: { code, seenAt: now, held: true }, read: true }
}

/** On to the next label. The last one still has to leave the view before it counts again. */
export function nextScan(gate: ScanGate): ScanGate {
  return { ...gate, held: false }
}
