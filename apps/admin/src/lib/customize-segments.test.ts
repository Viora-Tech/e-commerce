import { describe, expect, it } from 'vitest'
import { alignGlyphs, fitsCompactRow, segmentLayout } from './customize-segments'

const opts = (...labels: [string, string][]) => labels.map(([value, label]) => ({ value, label }))

describe('segmented layout', () => {
  it('draws alignment choices as icons', () => {
    const align = opts(['left', 'Left'], ['center', 'Center'], ['right', 'Right'])
    expect(segmentLayout(align)).toBe('icons')
    expect(alignGlyphs(align)).toEqual(['alignLeft', 'alignCenter', 'alignRight'])
    expect(
      segmentLayout(
        opts(['start', 'Left'], ['center', 'Center'], ['end', 'Right'], ['stretch', 'Stretch']),
      ),
    ).toBe('icons')
    expect(segmentLayout(opts(['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']))).toBe(
      'icons',
    )
  })

  it('keeps short text segments on the compact row', () => {
    expect(segmentLayout(opts(['fit', 'Fit'], ['fill', 'Fill']))).toBe('row')
    expect(segmentLayout(opts(['solid', 'Solid'], ['dashed', 'Dashed']))).toBe('row')
  })

  it('moves segments that would be cut to their own row', () => {
    expect(segmentLayout(opts(['narrow', 'Narrow'], ['normal', 'Normal'], ['none', 'None']))).toBe(
      'stacked',
    )
    expect(segmentLayout(opts(['column', 'Vertical'], ['row', 'Horizontal']))).toBe('stacked')
    expect(fitsCompactRow([])).toBe(true)
  })

  it('never treats a mixed list as alignment', () => {
    expect(alignGlyphs(opts(['left', 'Left'], ['auto', 'Auto']))).toBeNull()
  })
})
