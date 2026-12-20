import type { SheetParts } from './filter'

/**
 * A stylesheet's address holds what is in it, so any server can write it again from the address
 * alone: `s-4.1k.2b-AcQ` is "with the section files", units 4, 1k and 2b (base 36), and the
 * classes found in the markup as steps from one number to the next. `all` and `shared` are the
 * whole stylesheet, with and without the section files. Only read together with the version: the
 * numbers mean something else after the next build.
 */

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_~'

/** Longest address read back: no page comes near it. */
const MOST = 6000

/** Ascending numbers as steps, five bits a character, the sixth saying "more follows". */
function packNumbers(numbers: number[]): string {
  let out = ''
  let last = 0
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    let step = n - last
    last = n
    do {
      out += DIGITS[(step & 31) | (step > 31 ? 32 : 0)]
      step >>= 5
    } while (step > 0)
  }
  return out
}

function unpackNumbers(text: string): number[] | null {
  const out: number[] = []
  let last = 0
  let step = 0
  let shift = 0
  for (const char of text) {
    const digit = DIGITS.indexOf(char)
    if (digit < 0 || shift > 20) return null
    step |= (digit & 31) << shift
    if (digit & 32) shift += 5
    else {
      last += step
      out.push(last)
      step = 0
      shift = 0
    }
  }
  return out
}

export type Sheet = SheetParts | { whole: true; sections: boolean }

/** The file name of a stylesheet. */
export function sheetName(sheet: Sheet): string {
  if ('whole' in sheet) return sheet.sections ? 'all.css' : 'shared.css'
  const units = [...new Set(sheet.units)].sort((a, b) => a - b).map((n) => n.toString(36))
  return `${sheet.sections ? 's' : 'b'}-${units.join('.')}-${packNumbers(sheet.extra)}.css`
}

/** What a file name asks for; the whole stylesheet for one that cannot be read. */
export function sheetOf(name: string): Sheet {
  if (name === 'shared.css') return { whole: true, sections: false }
  const match = name.length > MOST ? null : /^([sb])-([0-9a-z.]*)-([\w~]*)\.css$/.exec(name)
  const extra = match && unpackNumbers(match[3] ?? '')
  if (!match || !extra) return { whole: true, sections: true }
  const units = (match[2] ?? '')
    .split('.')
    .filter(Boolean)
    .map((n) => Number.parseInt(n, 36))
  return { units, extra, sections: match[1] === 's' }
}
