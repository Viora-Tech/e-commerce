import 'server-only'
import data from '@/lib/page-styles/data'
import { type Sheet, sheetName, sheetOf } from './address'
import { writeSheet, writeWholeSheet } from './filter'
import { PAGE_STYLES_PATH } from './link'

/** Page stylesheets as files: their addresses, and the text behind one. */

/** Written sheets kept: a store has about ten page types, and one is about 400 KB of text. */
const MAX_KEPT = 60
const kept = new Map<string, string>()

/** A sheet's address, or null where pages load the whole stylesheet through Next (localhost). */
export function sheetHref(sheet: Sheet): string | null {
  return data ? `${PAGE_STYLES_PATH}/${data.version}/${sheetName(sheet)}` : null
}

/** The address of one unit's sheet alone (a document outside the store layout). */
export function unitSheetHref(name: string): string | null {
  const unit = Object.keys(data?.units ?? {}).indexOf(name)
  return sheetHref(
    unit < 0 ? { whole: true, sections: false } : { units: [unit], extra: [], sections: false },
  )
}

const BARE = 'bare.css'

/** The address of the bare 404's stylesheet. */
export function bareSheetHref(): string | null {
  return data ? `${PAGE_STYLES_PATH}/${data.version}/${BARE}` : null
}

/**
 * The stylesheet an address asks for. One of another version (a page from before a release) gets
 * the whole current one: the numbers in its name mean nothing now.
 */
export function sheetFile(version: string, name: string): { css: string; current: boolean } | null {
  if (!data) return null
  const current = version === data.version
  if (name === BARE) return { css: data.bare, current }
  const asked = sheetOf(name)
  const sheet: Sheet = current ? asked : { whole: true, sections: asked.sections }
  const key = sheetName(sheet)
  const known = kept.get(key)
  if (known !== undefined) {
    // Newest last, so the first one is the one to drop.
    kept.delete(key)
    kept.set(key, known)
    return { css: known, current }
  }
  const css = 'whole' in sheet ? writeWholeSheet(data, sheet.sections) : writeSheet(data, sheet)
  const oldest = kept.size >= MAX_KEPT ? kept.keys().next().value : undefined
  if (oldest !== undefined) kept.delete(oldest)
  kept.set(key, css)
  return { css, current }
}
