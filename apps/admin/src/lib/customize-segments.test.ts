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
    // Three six-letter words fit: Narrow | Normal | None, like the Hero's Small | Medium | Large.
    expect(segmentLayout(opts(['narrow', 'Narrow'], ['normal', 'Normal'], ['none', 'None']))).toBe(
      'row',
    )
  })

  it('moves segments that would be cut to their own row', () => {
    expect(
      segmentLayout(opts(['xs', 'Extra small'], ['s', 'Small'], ['m', 'Medium'], ['l', 'Large'])),
    ).toBe('stacked')
    expect(segmentLayout(opts(['a', 'Automatically'], ['m', 'Manually by hand']))).toBe('stacked')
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
    expect(labelFitsRow('Top padding')).toBe(labelFitsRow('Bottom padding'))
  })

  it('puts a segmented choice inline only with a short label and two or three choices', () => {
    const three = opts(['s', 'S'], ['m', 'M'], ['l', 'L'])
    expect(segmentsInline('Height', three)).toBe(true)
    // The Hero's Height: three words fit once three choices get tighter padding.
    expect(
      segmentsInline('Height', opts(['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'])),
    ).toBe(true)
    expect(segmentsInline('Between blocks', three)).toBe(true)
    expect(segmentsInline('Height', opts(['a', 'A'], ['b', 'B'], ['c', 'C'], ['d', 'D']))).toBe(
      false,
    )
    expect(segmentsInline('Space between the blocks', three)).toBe(false)
  })
})
