import { describe, expect, it } from 'vitest'
import {
  alignGlyphs,
  fitsCompactRow,
  labelFitsRow,
  segmentLayout,
  segmentsInline,
} from './customize-segments'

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

describe('compact row labels', () => {
  it('keeps short labels beside the control and sends long ones above', () => {
    expect(labelFitsRow('Background')).toBe(true)
    expect(labelFitsRow('Bottom padding')).toBe(true)
    expect(labelFitsRow('Overlay darkness (%)')).toBe(false)
    // The dynamic-source button takes room in the column.
    expect(labelFitsRow('Background', true)).toBe(true)
    expect(labelFitsRow('Button label text', true)).toBe(false)
  })

  it('puts a segmented choice inline only with a short label and two or three choices', () => {
    const three = opts(['s', 'S'], ['m', 'M'], ['l', 'L'])
    expect(segmentsInline('Height', three)).toBe(true)
    expect(segmentsInline('Between blocks', three)).toBe(true)
    expect(segmentsInline('Height', opts(['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D']))).toBe(
      false,
    )
    expect(segmentsInline('Space between the blocks', three)).toBe(false)
  })
})
