'use client'

import { useRef } from 'react'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import Icon from '../icon'
import BlocksBrowseFilterCard from './blocks-browse-filter-card'
import BlocksBrowseFilterForm from './blocks-browse-filter-form'
import BlocksBrowseSort from './blocks-browse-sort'
import { COUNT, FILTERS } from './blocks-browse-styles'
import { FILTERS_CARD } from './blocks-listing-styles'
import { BK } from './blocks-theme-styles'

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
  /**
   * `card`: with the sidebar layout a card at every width (no button of its own); with any other a
   * quiet Filters button that takes only its own room, for a row it shares with Sort by.
   */
  look?: 'plain' | 'card' | undefined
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
  look = 'plain',
}: BlocksBrowseFiltersProps) {
  // Hooks
  const sheet = useRef<HTMLDialogElement>(null)

  // Event handlers
  const handleOpen = () => sheet.current?.showModal()
  const handleClose = () => sheet.current?.close()

  // Early returns
  if (view.groups.length === 0)
    return showSort ? <BlocksBrowseSort view={view} editing={editing} /> : null
  if (look === 'card' && layout === 'sidebar')
    return (
      <BlocksBrowseFilterCard
        view={view}
        editing={editing}
        heading={heading}
        showCounts={showCounts}
        swatches={swatches}
      />
    )

  // Render logic
  const picked = view.active.length
  const drawer = layout === 'drawer'
  const card = look === 'card'
  const S = card ? FILTERS_CARD : FILTERS
  const form = { view, editing, showCounts, swatches }
  const button = (
    <button
      type="button"
      className={`${S.phoneButton} ${card ? BK.focus : drawer ? '' : 'md:hidden'}`}
      onClick={handleOpen}
    >
      {card ? copy.ui.filters : copy.ui.filter}
      {picked > 0 ? <span>({picked})</span> : null}
    </button>
  )

  return (
    <div
      className={card ? 'shrink-0' : 'w-full'}
      data-slot="filters"
      data-filters-wide={card || layout === 'sidebar' ? undefined : ''}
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
        className={`${S.sheet} ${drawer ? S.drawer : ''}`}
        aria-label={copy.ui.filters}
      >
        <div className={FILTERS.sheetHead}>
          <span className={`${card ? 'flex flex-col ' : ''}text-base font-semibold`}>
            {copy.ui.filters}
            {card ? <span className={COUNT}>{copy.ui.count(view.total)}</span> : null}
          </span>
          <button
            type="button"
            className={S.close}
            onClick={handleClose}
            aria-label={copy.ui.close}
          >
            {card ? <Icon name="close" size={18} /> : '×'}
          </button>
        </div>
        <div className={S.sheetBody}>
          <BlocksBrowseFilterForm {...form} idPrefix="sheet" look={card ? 'sheet' : 'plain'} />
        </div>
      </dialog>
    </div>
  )
}
