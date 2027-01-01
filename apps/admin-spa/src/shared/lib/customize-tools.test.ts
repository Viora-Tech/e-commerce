import { describe, expect, it } from 'vitest'
import { customizeToolsContent } from '@/data/customize-tools'
import { versionSummary } from './customize-tools'

const copy = customizeToolsContent.versions.summary
const names: Record<string, string> = {
  CategoryPanels: 'Category panels',
  ImageWithText: 'Image with text',
}
const nameOf = (type: string) => names[type] ?? type

describe('versionSummary', () => {
  it('says what a version changed, edits first', () => {
    expect(
      versionSummary(
        { edited: ['CategoryPanels'], added: ['ImageWithText'], removed: [] },
        nameOf,
        copy,
      ),
    ).toBe('Edited Category panels, added Image with text')
  })

  it('starts with a capital and names two, then a count', () => {
    expect(
      versionSummary({ edited: [], added: [], removed: ['A', 'B', 'C', 'D'] }, nameOf, copy),
    ).toBe('Removed A, B and 2 more')
    expect(versionSummary({ edited: [], added: [], removed: [] }, nameOf, copy)).toBe(copy.none)
  })
})
