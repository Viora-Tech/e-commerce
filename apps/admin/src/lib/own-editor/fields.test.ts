import { parseSectionFile } from '@commerce/theme-format'
import { describe, expect, it } from 'vitest'
import { fieldFromSetting, fieldsFromPuck, fieldsFromSchema, isFieldVisible } from './fields'

describe('fieldsFromPuck', () => {
  it('keeps drawn fields in order and leaves slots to Layers', () => {
    const list = fieldsFromPuck({
      heading: { type: 'text', label: 'Heading' },
      content: { type: 'slot' },
      count: { type: 'number', min: 1 },
      items: { type: 'array', arrayFields: {} },
      junk: null,
    })
    expect(list.map((f) => f.key)).toEqual(['heading', 'count', 'items'])
    expect(list[0]?.field.label).toBe('Heading')
    expect(fieldsFromPuck(undefined)).toEqual([])
  })
})

describe('fieldFromSetting', () => {
  const base = { key: 'k', label: 'K', line: 1 }

  it('maps each .section type to the field the Puck editor draws for it', () => {
    expect(fieldFromSetting({ ...base, type: 'text' }).type).toBe('text')
    expect(fieldFromSetting({ ...base, type: 'textarea' }).type).toBe('textarea')
    expect(fieldFromSetting({ ...base, type: 'checkbox' })).toMatchObject({
      type: 'radio',
      options: [
        { label: 'Yes', value: true },
        { label: 'No', value: false },
      ],
    })
    expect(fieldFromSetting({ ...base, type: 'range', min: 0, max: 10, unit: 'px' })).toMatchObject(
      { type: 'number', min: 0, max: 10, unit: 'px' },
    )
    expect(fieldFromSetting({ ...base, type: 'color' })).toMatchObject({ colourPicker: true })
    expect(fieldFromSetting({ ...base, type: 'product' })).toMatchObject({ productPicker: true })
    expect(fieldFromSetting({ ...base, type: 'collection' })).toMatchObject({
      collectionPicker: 'pick',
    })
    expect(fieldFromSetting({ ...base, type: 'menu' })).toMatchObject({ menuPicker: true })
    expect(fieldFromSetting({ ...base, type: 'image' }).type).toBe('object')
    expect(fieldFromSetting({ ...base, type: 'text', info: 'Shown on top' })).toMatchObject({
      metadata: { help: 'Shown on top' },
    })
  })
})

describe('fieldsFromSchema', () => {
  const file = `---
name: Hero
settings:
  heading: text = "New arrivals"
  layout: select(left, center) = left
  show_badge: checkbox = true
blocks:
  slide: label "Slide"
    caption: text
---
<section>{{ section.settings.heading }}</section>
`

  it("reads a .section file's settings, and one block kind's", () => {
    const { schema, errors } = parseSectionFile(file)
    expect(errors).toEqual([])
    expect(fieldsFromSchema(schema).map((f) => [f.key, f.field.type])).toEqual([
      ['heading', 'text'],
      ['layout', 'select'],
      ['show_badge', 'radio'],
    ])
    expect(fieldsFromSchema(schema, 'slide').map((f) => f.key)).toEqual(['caption'])
    expect(fieldsFromSchema(schema, 'nope')).toEqual([])
  })
})

describe('isFieldVisible', () => {
  it('follows visibleIf: is, not, and set', () => {
    expect(isFieldVisible({ type: 'text' }, {})).toBe(true)
    const is = { type: 'text', visibleIf: { field: 'mode', is: 'marquee' } } as const
    expect(isFieldVisible(is, { mode: 'marquee' })).toBe(true)
    expect(isFieldVisible(is, { mode: 'grid' })).toBe(false)
    const not = { type: 'text', visibleIf: { field: 'mode', not: 'grid' } } as const
    expect(isFieldVisible(not, { mode: 'grid' })).toBe(false)
    const set = { type: 'text', visibleIf: { field: 'link', empty: false } } as const
    expect(isFieldVisible(set, { link: '' })).toBe(false)
    expect(isFieldVisible(set, { link: '/shop' })).toBe(true)
  })
})
