import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { CHIPS } from './blocks-browse-styles'

type BlocksBrowseChipsProps = { view: BlocksBrowseView }

/** The picked filters as chips, each a link that drops it, and Clear all. */
export default function BlocksBrowseChips({ view }: BlocksBrowseChipsProps) {
  // Early returns
  if (view.active.length === 0) return null

  return (
    <ul className={CHIPS.root} data-slot="active-filters">
      {view.active.map((c) => (
        <li key={c.href}>
          <a href={c.href} className={CHIPS.chip} aria-label={copy.ui.remove(c.label)}>
            {c.label}
            <span aria-hidden="true">×</span>
          </a>
        </li>
      ))}
      <li>
        <a href={view.clearHref} className={CHIPS.clear}>
          {copy.ui.clearAll}
        </a>
      </li>
    </ul>
  )
}
