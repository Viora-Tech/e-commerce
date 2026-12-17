'use client'

import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { sortHref } from './blocks-browse-sort-href'
import { SORT } from './blocks-browse-styles'
import { BK } from './blocks-theme-styles'

type BlocksBrowseSortProps = { view: BlocksBrowseView; editing: boolean }

/** Sort by: a select that reloads the listing in the chosen order. */
export default function BlocksBrowseSort({ view, editing }: BlocksBrowseSortProps) {
  // Event handlers
  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    if (!editing) window.location.assign(sortHref(view, e.target.value))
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
