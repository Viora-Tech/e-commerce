'use client'

import { useRef } from 'react'
import { blocksHeaderContent } from '../../data/blocks-header'
import { cx } from '../../slot-types'
import { applyThemeMode, shownTheme } from '../../theme-mode'
import { DROPDOWN, MODE_LABEL } from '../blocks-theme/blocks-header-styles'
import { BK } from '../blocks-theme/blocks-theme-styles'
import Icon from '../icon'

const copy = blocksHeaderContent.row

/**
 * The light and dark switch as a menu row: it says what a click gives. An imported theme that
 * brings its own switch script drives the button through `data-theme-toggle`; where none has
 * answered the click, the row changes the store's mode itself.
 */
export default function KitThemeRow() {
  // Hooks
  const before = useRef<'dark' | 'light'>('light')

  // Event handlers
  const handleBefore = () => {
    before.current = shownTheme()
  }
  const handleClick = () => {
    const now = shownTheme()
    const answered = now !== before.current
    // The theme's own script keeps the choice for its pages only: say it again, so pages it does
    // not draw (checkout, account) follow the shopper too.
    applyThemeMode(answered ? now : before.current === 'dark' ? 'light' : 'dark')
  }

  // Render logic
  return (
    <button
      type="button"
      data-theme-toggle=""
      suppressHydrationWarning
      onClickCapture={handleBefore}
      onClick={handleClick}
      className={cx(DROPDOWN.row, BK.focus)}
    >
      <span className={MODE_LABEL.onLight}>
        <span className={DROPDOWN.glyph}>
          <Icon name="moon" size={18} />
        </span>
        {copy.toDark}
      </span>
      <span className={MODE_LABEL.onDark}>
        <span className={DROPDOWN.glyph}>
          <Icon name="sun" size={18} />
        </span>
        {copy.toLight}
      </span>
    </button>
  )
}
