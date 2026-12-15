import { describe, expect, it } from 'vitest'
import {
  filterCategories,
  firstItem,
  type PickerCategory,
  pickerRows,
  readableType,
  stepRow,
} from './customize-add-picker'

const item = (key: string, label: string, description = '', handle?: string) => ({
  key,
  label,
  description,
  type: key,
  handle,
  add: { kind: 'type' as const, type: key },
})

const CATEGORIES: PickerCategory[] = [
  { id: 'banners', title: 'Banners', items: [item('Hero', 'Hero'), item('Cta', 'Call to action')] },
  { id: 'text', title: 'Text', items: [item('RichText', 'Rich text', 'Formatted text')] },
  { id: 'imported', title: 'Theme', items: [item('i1', 'Marquee', '', 'zd-marquee')] },
]

describe('add picker rows', () => {
  it('shows the items of open categories only', () => {
    const rows = pickerRows(CATEGORIES, new Set(['text']), false)
    expect(rows.map((r) => r.key)).toEqual(['c:banners', 'c:text', 'RichText', 'c:imported'])
  })

  it('lists search matches flat, with no category rows, each once', () => {
    const rows = pickerRows(filterCategories(CATEGORIES, 'text'), new Set(), true)
    expect(rows.map((r) => r.key)).toEqual(['RichText'])
    const twice = [...CATEGORIES, { id: 'again', title: 'Again', items: [item('Hero', 'Hero')] }]
    expect(pickerRows(filterCategories(twice, 'hero'), new Set(), true).map((r) => r.key)).toEqual([
      'Hero',
    ])
  })

  it('puts a part label over the first item of each part in an open category', () => {
    const labelled: PickerCategory[] = [
      { ...CATEGORIES[0], labels: { Cta: 'Calls' } } as PickerCategory,
    ]
    const rows = pickerRows(labelled, new Set(['banners']), false)
    expect(rows.map((r) => (r.kind === 'item' ? r.label : undefined))).toEqual([
      undefined,
      undefined,
      'Calls',
    ])
  })

  it('matches names, descriptions and file names', () => {
    expect(filterCategories(CATEGORIES, 'formatted')[0]?.items[0]?.key).toBe('RichText')
    expect(filterCategories(CATEGORIES, 'zd-marq')[0]?.items[0]?.key).toBe('i1')
    expect(filterCategories(CATEGORIES, 'zzz')).toEqual([])
  })

  it('steps through the rows with wrap-around', () => {
    const rows = pickerRows(CATEGORIES, new Set(['banners']), false)
    expect(stepRow(rows, null, 1)).toBe('c:banners')
    expect(stepRow(rows, null, -1)).toBe('c:imported')
    expect(stepRow(rows, 'c:banners', 1)).toBe('Hero')
    expect(stepRow(rows, 'c:imported', 1)).toBe('c:banners')
    expect(stepRow([], null, 1)).toBeNull()
  })

  it('previews the first item before the pointer reaches one', () => {
    expect(firstItem(pickerRows(CATEGORIES, new Set(['text']), false))?.key).toBe('RichText')
    expect(firstItem(pickerRows(CATEGORIES, new Set(), false))).toBeNull()
  })
})

describe('readableType', () => {
  it('turns a type with no label into words, without the pack prefix', () => {
    expect(readableType('BlocksFeatures')).toBe('Features')
    expect(readableType('BlocksImageWithText')).toBe('Image with text')
    expect(readableType('KitStickyBar')).toBe('Sticky bar')
    expect(readableType('Blocks')).toBe('Blocks')
    expect(readableType('RichText')).toBe('Rich text')
  })
})

describe('search matches with the same name', () => {
  const words = {
    theme: 'From your theme',
    saved: 'My sections',
    types: { KitVideo: 'Only video' },
  }
  const own = (key: string, handle: string) => ({
    ...item(key, 'Video', '', handle),
    add: { kind: 'imported' as const, type: handle, preset: 0, name: 'Video' },
  })
  const details = (items: PickerCategory['items']) =>
    pickerRows([{ id: 'a', title: 'A', items }], new Set(), true, words).map((r) =>
      r.kind === 'item' ? r.detail : null,
    )

  it('says what each one is, and nothing for a name of its own', () => {
    expect(
      details([
        own('i1', 'video'),
        item('KitVideo', 'Video'),
        item('Other', 'Video', 'A described one'),
        item('VideoHero', 'Video hero'),
      ]),
    ).toEqual(['From your theme', 'Only video', 'A described one', undefined])
  })

  it("tells two of the theme's own apart by their file", () => {
    expect(details([own('i1', 'video'), own('i2', 'video-scrub')])).toEqual([
      'video',
      'video-scrub',
    ])
  })
})
