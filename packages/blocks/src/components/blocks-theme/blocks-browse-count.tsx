import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { COUNT, COUNT_LARGE } from './blocks-browse-styles'

type BlocksBrowseCountProps = {
  view: BlocksBrowseView
  /** `short`: the number alone; `large`: as a heading, naming the words that found nothing. */
  look?: 'plain' | 'short' | 'large' | undefined
}

/** How many products the listing has; on a search, for which words (and any correction). */
export default function BlocksBrowseCount({ view, look = 'plain' }: BlocksBrowseCountProps) {
  // Render logic
  const text =
    look !== 'short' && view.kind === 'search' && view.q
      ? look === 'large' && view.total === 0
        ? copy.ui.noResults(view.q)
        : copy.ui.results(view.total, view.q)
      : copy.ui.count(view.total)

  return (
    <div className="flex flex-col gap-1">
      <p className={look === 'large' ? COUNT_LARGE : COUNT} aria-live="polite">
        {text}
      </p>
      {view.corrected ? <p className={COUNT}>{copy.ui.corrected(view.corrected)}</p> : null}
    </div>
  )
}
