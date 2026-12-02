/** SOURCE OF TRUTH: xlsxSheets
 * WHAT:  reads the cell text of every sheet in an .xlsx file (unzipped with fflate): shared
 *        strings, inline strings, numbers and booleans, each row as a string array.
 * WHY:   couriers export their wallet or billing statement as .xlsx (Delhivery's "Wallet
 *        transactions"), and the import should take the file as downloaded, without a library
 *        for the few cells it needs.
 * WHERE: courier-bill/import.ts.
 *
 * Not a full reader: no formulas (their cached value is read), no dates as serial numbers
 * (couriers write dates as text), no styles.
 */
import { strFromU8, unzipSync } from 'fflate'

export type Sheet = { name: string; rows: string[][] }

/** Files over this many bytes unzipped are refused (a wallet export for a year is ~2 MB). */
const MAX_UNZIPPED_BYTES = 40_000_000

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
}

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    }
    return ENTITIES[e.toLowerCase()] ?? ''
  })
}

/** The text of every `<t>` inside one string item (rich text has several runs). */
function textOf(xml: string): string {
  let out = ''
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1] ?? ''
  return unescapeXml(out)
}

/** "BC12" -> 54 (0-based column index). */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? ''
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

function sheetRows(xml: string, shared: readonly string[]): string[][] {
  const rows: string[][] = []
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = []
    let next = 0
    for (const cell of (row[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cell[1] ?? ''
      const body = cell[2] ?? ''
      const ref = /\br="([A-Z]+)\d+"/.exec(attrs)?.[1]
      const col = ref ? columnIndex(ref) : next
      next = col + 1
      const type = /\bt="([^"]+)"/.exec(attrs)?.[1]
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
      let text = ''
      if (type === 's') text = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') text = textOf(body)
      else if (type === 'b') text = v === '1' ? 'TRUE' : 'FALSE'
      else text = v != null ? unescapeXml(v) : ''
      while (cells.length < col) cells.push('')
      cells[col] = text
    }
    rows.push(cells)
  }
  return rows
}

/** True when the bytes are a zip file (an .xlsx is one). */
export function isZip(bytes: Uint8Array): boolean {
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
}

/** Every sheet of an .xlsx, in workbook order, with its name. Throws on a file that is not one. */
export function xlsxSheets(bytes: Uint8Array): Sheet[] {
  let total = 0
  const files = unzipSync(bytes, {
    filter: (f) => {
      total += f.originalSize
      if (total > MAX_UNZIPPED_BYTES) throw new Error('The spreadsheet is too large to read.')
      return f.name.startsWith('xl/')
    },
  })
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : '')
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    textOf(m[1] ?? ''),
  )
  const rels = new Map(
    [
      ...read('xl/_rels/workbook.xml.rels').matchAll(
        /<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g,
      ),
    ].map((m) => [m[1] ?? '', (m[2] ?? '').replace(/^\/?xl\//, '').replace(/^\//, '')]),
  )
  const sheets: Sheet[] = []
  for (const m of read('xl/workbook.xml').matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const attrs = m[1] ?? ''
    const name = unescapeXml(/\bname="([^"]*)"/.exec(attrs)?.[1] ?? '')
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1] ?? ''
    const target = rels.get(rid)
    const xml = target ? read(`xl/${target}`) : ''
    if (xml) sheets.push({ name, rows: sheetRows(xml, shared) })
  }
  if (sheets.length === 0) throw new Error('No sheets found in the spreadsheet.')
  return sheets
}
