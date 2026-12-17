import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import BlocksBrowseFilterForm from './blocks-browse-filter-form'
import { FILTER_CARD, FILTERS_CARD } from './blocks-listing-styles'
import { BK } from './blocks-theme-styles'

type BlocksBrowseFilterCardProps = {
  view: BlocksBrowseView
  editing: boolean
  heading?: string | undefined
  showCounts: boolean
  swatches: boolean
}

/**
 * The filters as a card beside the products: its heading with Clear all once something is picked,
 * then the groups. It is as tall as the window at most; the Columns block keeps it in view.
 */
export default function BlocksBrowseFilterCard({
  view,
  editing,
  heading,
  showCounts,
  swatches,
}: BlocksBrowseFilterCardProps) {
  // Render logic
  return (
    <aside
      className={FILTER_CARD.root}
      aria-label={heading || copy.ui.filters}
      data-slot="filters"
      data-look="card"
    >
      <div className={FILTER_CARD.head}>
        <h2 className={FILTERS_CARD.heading}>{heading || copy.ui.filters}</h2>
        {view.active.length > 0 ? (
          <a href={view.clearHref} className={`${FILTER_CARD.clear} ${BK.focus}`}>
            {copy.ui.clearAll}
          </a>
        ) : null}
      </div>
      <BlocksBrowseFilterForm
        view={view}
        editing={editing}
        showCounts={showCounts}
        swatches={swatches}
        idPrefix="side"
        look="card"
      />
    </aside>
  )
}
