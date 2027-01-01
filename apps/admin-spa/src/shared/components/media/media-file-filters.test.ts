import { describe, expect, it, vi } from 'vitest'
import { filesPageContent } from '@/data/files-page'
import {
  CLEAR_FILES_FILTERS,
  filesFilterGroups,
  sortFromApi,
  sortToApi,
} from './media-file-filters'

describe('Files table sort', () => {
  it('maps every column and direction to the API sort and back', () => {
    const cases = [
      [{ id: 'date', desc: false }, 'oldest'],
      [{ id: 'name', desc: false }, 'name'],
      [{ id: 'name', desc: true }, 'nameDesc'],
      [{ id: 'size', desc: true }, 'size'],
      [{ id: 'size', desc: false }, 'smallest'],
    ] as const
    for (const [sort, api] of cases) {
      expect(sortToApi(sort)).toBe(api)
      expect(sortFromApi(api)).toEqual(sort)
    }
  })

  it('treats newest first as the default (no sort in the URL)', () => {
    expect(sortToApi({ id: 'date', desc: true })).toBeNull()
    expect(sortToApi(null)).toBeNull()
    expect(sortFromApi(null)).toBeNull()
    expect(sortFromApi('newest')).toBeNull()
  })
})

describe('Files filters', () => {
  it('offers File size, Used in and Alt text, and narrows picked values', () => {
    const onChange = vi.fn()
    const groups = filesFilterGroups(
      { size: null, used: 'unused', alt: null },
      filesPageContent.filters,
      onChange,
    )
    expect(groups.map((g) => g.key)).toEqual(['size', 'used', 'alt'])
    const alt = groups[2]
    if (alt?.type !== 'select') throw new Error('alt is a select')
    alt.onChange('without')
    alt.onChange('bogus')
    expect(onChange).toHaveBeenNthCalledWith(1, { alt: 'without' })
    expect(onChange).toHaveBeenNthCalledWith(2, { alt: null })
  })

  it('clears every filter', () => {
    expect(CLEAR_FILES_FILTERS).toEqual({ size: null, used: null, alt: null })
  })
})
