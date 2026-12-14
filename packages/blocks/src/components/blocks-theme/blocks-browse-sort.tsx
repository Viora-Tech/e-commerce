'use client'

import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { SORT } from './blocks-browse-styles'
import { BK } from './blocks-theme-styles'

type BlocksBrowseSortProps = { view: BlocksBrowseView; editing: boolean }

/** The listing's address with another sort, filters and words kept (page back to 1). */
const hrefFor = (view: BlocksBrowseView, sort: string) => {
  const url = new URL(view.pageHref.replace('{page}', '1'), 'http://x')
  url.searchParams.delete('page')
  url.searchParams.set('sort_by', sort)
  return `${url.pathname}${url.search}`
}

/** Sort by: a select that reloads the listing in the chosen order. */
export default function BlocksBrowseSort({ view, editing }: BlocksBrowseSortProps) {
  // Event handlers
  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (!editing) window.location.assign(hrefFor(view, e.target.value))
  }

  // Early returns
  if (view.sorts.length < 2) return null

  return (
    <label className={SORT.root}>
      <span>{copy.ui.sortBy}</span>
      <select
        className={`${SORT.select} ${BK.focus}`}
        defaultValue={view.sort}
        onChange={handleChange}
      >
        {view.sorts.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  )
}
