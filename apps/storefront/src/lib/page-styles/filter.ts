/**
 * Writes one page's stylesheet: the whole stylesheet with the rules left out that cannot match
 * anything on the page, in the order they had. Keeping the order is the point. A utility class
 * repeated in a second file would win over another one it used to lose to (`flex` after
 * `md:hidden`), so a page gets one filtered copy of everything, never a file per section.
 * Pure; the data comes from `scripts/page-styles/build.mjs`.
 */

/** Always kept, kept when one of the class lists is all on the page, or an at-rule around more. */
export type RuleNode =
  | string
  | [needs: number[][], text: string]
  | { at: string; nodes: RuleNode[] }

export type PageStylesData = {
  /** Content hash: part of every stylesheet's address. */
  version: string
  /** Class names; everything below counts by their place here. */
  classes: string[]
  /** Classes every page keeps: named in the source, use not traced. */
  always: number[]
  /** What each section type, page and app can use (`scripts/page-styles/units.mjs`). */
  units: Record<string, number[]>
  /** `globals.css`, and the section files that follow it on pages with our own sections. */
  shared: RuleNode[]
  sections: RuleNode[]
  /** The whole stylesheet of the bare 404 (`app/not-found.tsx`). */
  bare: string
}

/** What one stylesheet holds: the units on the page, classes found in its markup, and whether our
 *  section files belong to it (an imported theme's page without our sections leaves them out). */
export type SheetParts = { units: number[]; extra: number[]; sections: boolean }

function write(nodes: RuleNode[], has: ((i: number) => boolean) | null): string {
  let out = ''
  for (const node of nodes) {
    if (typeof node === 'string') out += node
    else if (Array.isArray(node)) {
      const [needs, text] = node
      if (has === null || needs.some((classes) => classes.every(has))) out += text
    } else {
      const inside = write(node.nodes, has)
      if (inside) out += `${node.at}{${inside}}`
    }
  }
  return out
}

/** The page's stylesheet. */
export function writeSheet(data: PageStylesData, parts: SheetParts): string {
  const names = Object.keys(data.units)
  const here = new Set([...data.always, ...parts.extra])
  for (const unit of parts.units) {
    const name = names[unit]
    for (const i of (name && data.units[name]) || []) here.add(i)
  }
  const has = (i: number) => here.has(i)
  return write(data.shared, has) + (parts.sections ? write(data.sections, has) : '')
}

/** Every rule, for a page that could not say what it needs. */
export function writeWholeSheet(data: PageStylesData, sections: boolean): string {
  return write(data.shared, null) + (sections ? write(data.sections, null) : '')
}
