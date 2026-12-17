import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import type { BlocksBrowseView } from '../../types'
import { CHIPS } from './blocks-browse-styles'
import { CHIPS_SOFT, QUIET_SMALL } from './blocks-listing-styles'
import { BK } from './blocks-theme-styles'

type BlocksBrowseChipsProps = {
  view: BlocksBrowseView
  /** `soft`: larger, square-cornered; `clear`: no chips, one Clear all button. */
  look?: 'pills' | 'soft' | 'clear' | undefined
}

/** The picked filters as chips, each a link that drops it, and Clear all. */
export default function BlocksBrowseChips({ view, look = 'pills' }: BlocksBrowseChipsProps) {
  // Early returns
  if (view.active.length === 0) return null

  // Render logic
  const S = look === 'soft' ? CHIPS_SOFT : CHIPS

  return look === 'clear' ? (
    <a href={view.clearHref} className={`${QUIET_SMALL} ${BK.focus}`}>
      {copy.ui.clearAll}
    </a>
  ) : (
    <ul className={S.root} data-slot="active-filters">
      {view.active.map((c) => (
        <li key={c.href}>
          <a href={c.href} className={S.chip} aria-label={copy.ui.remove(c.label)}>
            {c.label}
            <span aria-hidden="true">×</span>
          </a>
        </li>
      ))}
      <li>
        <a href={view.clearHref} className={S.clear}>
          {copy.ui.clearAll}
        </a>
      </li>
    </ul>
  )
}
