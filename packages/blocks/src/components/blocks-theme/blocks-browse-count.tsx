import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { COUNT } from './blocks-browse-styles'

type BlocksBrowseCountProps = { view: BlocksBrowseView }

/** How many products the listing has; on a search, for which words (and any correction). */
export default function BlocksBrowseCount({ view }: BlocksBrowseCountProps) {
  // Render logic
  const text =
    view.kind === 'search' && view.q
      ? copy.ui.results(view.total, view.q)
      : copy.ui.count(view.total)

  return (
    <div className="flex flex-col gap-1">
      <p className={COUNT} aria-live="polite">
        {text}
      </p>
      {view.corrected ? <p className={COUNT}>{copy.ui.corrected(view.corrected)}</p> : null}
    </div>
  )
}
