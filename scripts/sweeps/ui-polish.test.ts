/**
 * Sweep: the parts of "UI polish" (docs/conventions.md) a script can check.
 *
 * 1. No thin text: `font-thin`, `font-extralight`, `font-light`. Small thin text is hard to read.
 * 2. No `h-screen` (min/max too) or `100vh` in a class: on a phone it is taller than what is
 *    visible, so the bottom is cut off. `svh` for a first screen, `dvh` for a drawer or panel.
 *
 * No allow-list: fix the class.
 */
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { listFiles, loadSourceFile, toRel } from './walk'

const SCOPE_ROOTS = [
  'apps/admin/src',
  'apps/admin-spa/src/shared',
  'apps/storefront/src',
  'apps/www/src',
  'packages/ui/src',
  'packages/blocks/src',
  'packages/editor/src',
]

const THIN = /(?:^|[\s:!])font-(?:thin|extralight|light)(?=[\s!]|$)/
const SCREEN = /(?:^|[\s:!])(?:min-|max-)?h-screen(?=[\s!]|$)|\[[^\]\s]*100vh[^\]\s]*\]/

/** String literals and the fixed parts of template literals. */
function classTexts(sf: ts.SourceFile): string[] {
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (ts.isStringLiteralLike(n)) out.push(n.text)
    if (ts.isTemplateExpression(n)) {
      out.push([n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join(' '))
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

describe('sweep: ui-polish', () => {
  it('spots the classes it is for and leaves others alone', () => {
    for (const bad of ['font-light', 'p-2 md:font-thin', 'font-extralight!'])
      expect(THIN.test(bad), bad).toBe(true)
    for (const fine of ['font-normal', 'font-lighter-face', 'my-font-light-x'])
      expect(THIN.test(fine), fine).toBe(false)
    for (const bad of ['h-screen', 'lg:min-h-screen', 'h-[calc(100vh-4rem)]'])
      expect(SCREEN.test(bad), bad).toBe(true)
    for (const fine of ['h-dvh', 'min-h-svh', 'h-[100dvh]', 'w-screen'])
      expect(SCREEN.test(fine), fine).toBe(false)
  })

  it('no thin text and no 100vh heights', async () => {
    const hits: string[] = []
    for (const file of await listFiles(SCOPE_ROOTS, { includeTests: false })) {
      for (const text of classTexts(loadSourceFile(file))) {
        if (THIN.test(text)) hits.push(`${toRel(file)}: thin text`)
        if (SCREEN.test(text)) hits.push(`${toRel(file)}: 100vh height`)
      }
    }
    expect(hits, `use font-normal or heavier, and svh or dvh:\n${hits.join('\n')}`).toEqual([])
  })
})
