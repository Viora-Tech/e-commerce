import type { FilterGroup } from '@/components/table/filter-panel'
import type { filesPageContent } from '@/data/files-page'
import type { MediaListQuery } from './use-media-library-data'

export const SIZE_FILTERS = ['small', 'medium', 'large'] as const
export const USED_FILTERS = ['used', 'unused'] as const
export const ALT_FILTERS = ['with', 'without'] as const

export type FilesFilterPatch = Partial<Pick<MediaListQuery, 'size' | 'used' | 'alt'>>

/** Every Files filter cleared. */
export const CLEAR_FILES_FILTERS: Required<FilesFilterPatch> = {
  size: null,
  used: null,
  alt: null,
}

/** One of `list`, or null: a URL value narrowed to a known filter value. */
function pick<T extends string>(list: readonly T[], value: string | null): T | null {
  return list.find((v) => v === value) ?? null
}

/**
 * The Files table's Filter menu (Shopify: File size, Used in, Alt text). The type lives in the
 * views select, as All / Images / Videos / Documents.
 */
export function filesFilterGroups(
  q: Pick<MediaListQuery, 'size' | 'used' | 'alt'>,
  copy: (typeof filesPageContent)['filters'],
  onChange: (patch: FilesFilterPatch) => void,
): FilterGroup[] {
  return [
    {
      key: 'size',
      label: copy.size.label,
      type: 'select',
      options: SIZE_FILTERS.map((v) => ({ value: v, label: copy.size[v] })),
      value: q.size,
      onChange: (next) => onChange({ size: pick(SIZE_FILTERS, next) }),
      anyLabel: copy.size.any,
    },
    {
      key: 'used',
      label: copy.used.label,
      type: 'select',
      options: USED_FILTERS.map((v) => ({ value: v, label: copy.used[v] })),
      value: q.used,
      onChange: (next) => onChange({ used: pick(USED_FILTERS, next) }),
      anyLabel: copy.used.any,
    },
    {
      key: 'alt',
      label: copy.alt.label,
      type: 'select',
      options: ALT_FILTERS.map((v) => ({ value: v, label: copy.alt[v] })),
      value: q.alt,
      onChange: (next) => onChange({ alt: pick(ALT_FILTERS, next) }),
      anyLabel: copy.alt.any,
    },
  ]
}

/** The table's sort as the API names it; null (or Date added, newest first) is the default. */
export function sortToApi(sort: { id: string; desc: boolean } | null): MediaListQuery['sort'] {
  if (!sort) return null
  if (sort.id === 'name') return sort.desc ? 'nameDesc' : 'name'
  if (sort.id === 'size') return sort.desc ? 'size' : 'smallest'
  if (sort.id === 'date') return sort.desc ? null : 'oldest'
  return null
}

/** The API sort shown as the table's column and direction. */
export function sortFromApi(sort: MediaListQuery['sort']): { id: string; desc: boolean } | null {
  switch (sort) {
    case 'oldest':
      return { id: 'date', desc: false }
    case 'name':
      return { id: 'name', desc: false }
    case 'nameDesc':
      return { id: 'name', desc: true }
    case 'size':
      return { id: 'size', desc: true }
    case 'smallest':
      return { id: 'size', desc: false }
    default:
      return null
  }
}
