'use client'

import { useRef } from 'react'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import BlocksBrowseFilterForm from './blocks-browse-filter-form'
import BlocksBrowseSort from './blocks-browse-sort'
import { FILTERS } from './blocks-browse-styles'

/** Beside the products, in a row above them, or behind a button at every width. */
export type FiltersLayout = 'sidebar' | 'bar' | 'drawer'

type BlocksBrowseFiltersProps = {
  view: BlocksBrowseView
  /** In the editor the form never navigates. */
  editing: boolean
  heading?: string | undefined
  layout?: FiltersLayout | undefined
  /** The Sort by menu with the filters, for pages without the Sort block. */
  showSort?: boolean | undefined
  showCounts?: boolean | undefined
  /** A dot of its colour before each value of a colour filter. */
  swatches?: boolean | undefined
}

/**
 * The listing's filters: a sidebar of groups on a computer, a row of menus above the products, or
 * a panel from the right behind a Filter button. On a phone every layout is the Filter button,
 * with the same form in a sheet from the bottom. A plain GET form, so it works before scripts
 * load; a tick submits straight away, prices on Apply.
 */
export default function BlocksBrowseFilters({
  view,
  editing,
  heading,
  layout = 'sidebar',
  showSort = false,
  showCounts = true,
  swatches = false,
}: BlocksBrowseFiltersProps) {
  // Hooks
  const sheet = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = () => sheet.current?.showModal()
  const handleClose = () => sheet.current?.close()

  // Early returns
  if (view.groups.length === 0)
    return showSort ? <BlocksBrowseSort view={view} editing={editing} /> : null

  // Render logic
  const picked = view.active.length
  const drawer = layout === 'drawer'
  const form = { view, editing, showCounts, swatches }
  const button = (
    <button
      type="button"
      className={`${FILTERS.phoneButton} ${drawer ? '' : 'md:hidden'}`}
      onClick={handleOpen}
    >
      {copy.ui.filter}
      {picked > 0 ? <span>({picked})</span> : null}
    </button>
  )

  return (
    <div
      className="w-full"
      data-slot="filters"
      data-filters-wide={layout === 'sidebar' ? undefined : ''}
    >
      {showSort ? (
        <div className={`${FILTERS.head} ${layout === 'bar' ? 'md:hidden' : ''}`}>
          {button}
          <BlocksBrowseSort view={view} editing={editing} />
        </div>
      ) : (
        button
      )}
      {layout === 'sidebar' ? (
        <div className={FILTERS.sidebar}>
          {heading ? <h2 className={FILTERS.heading}>{heading}</h2> : null}
          <BlocksBrowseFilterForm {...form} idPrefix="side" />
        </div>
      ) : null}
      {layout === 'bar' ? (
        <div className={FILTERS.bar}>
          {heading ? <span className={FILTERS.barHeading}>{heading}</span> : null}
          <BlocksBrowseFilterForm {...form} idPrefix="bar" menus />
          {showSort ? (
            <div className="ml-auto">
              <BlocksBrowseSort view={view} editing={editing} />
            </div>
          ) : null}
        </div>
      ) : null}
      <dialog
        ref={sheet}
        className={`${FILTERS.sheet} ${drawer ? FILTERS.drawer : ''}`}
        aria-label={copy.ui.filters}
      >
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
          <BlocksBrowseFilterForm {...form} idPrefix="sheet" />
        </div>
      </dialog>
    </div>
  )
}
