'use client'

import { useRef } from 'react'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import BlocksBrowseFilterForm from './blocks-browse-filter-form'
import { FILTERS } from './blocks-browse-styles'

type BlocksBrowseFiltersProps = {
  view: BlocksBrowseView
  /** In the editor the form never navigates. */
  editing: boolean
  heading?: string | undefined
}

/**
 * The listing's filters: a sidebar of groups on a computer; on a phone a Filter button that opens
 * the same form in a sheet from the bottom. A plain GET form, so it works before scripts load;
 * a tick submits straight away, prices on Apply.
 */
export default function BlocksBrowseFilters({ view, editing, heading }: BlocksBrowseFiltersProps) {
  // Hooks
  const sheet = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = () => sheet.current?.showModal()
  const handleClose = () => sheet.current?.close()

  // Early returns
  if (view.groups.length === 0) return null

  // Render logic
  const picked = view.active.length

  return (
    <div className="w-full" data-slot="filters">
      <button type="button" className={FILTERS.phoneButton} onClick={handleOpen}>
        {copy.ui.filter}
        {picked > 0 ? <span>({picked})</span> : null}
      </button>
      <div className={FILTERS.sidebar}>
        {heading ? <h2 className={FILTERS.heading}>{heading}</h2> : null}
        <BlocksBrowseFilterForm view={view} editing={editing} idPrefix="side" />
      </div>
      <dialog ref={sheet} className={FILTERS.sheet} aria-label={copy.ui.filters}>
        <div className={FILTERS.sheetHead}>
          <span className="text-base font-semibold">{copy.ui.filters}</span>
          <button
            type="button"
            className={FILTERS.close}
            onClick={handleClose}
            aria-label={copy.ui.close}
          >
            ×
          </button>
        </div>
        <div className={FILTERS.sheetBody}>
          <BlocksBrowseFilterForm view={view} editing={editing} idPrefix="sheet" />
        </div>
      </dialog>
    </div>
  )
}
