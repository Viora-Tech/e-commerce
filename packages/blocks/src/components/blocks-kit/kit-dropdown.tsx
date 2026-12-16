'use client'

import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
} from 'react'
import { cx } from '../../slot-types'
import { DROPDOWN, HEADER_BUTTON } from '../blocks-theme/blocks-header-styles'
import Icon from '../icon'

type KitDropdownProps = {
  id?: string | undefined
  /** Read out as the button's name. */
  label: string
  /** The panel's width in px. */
  width: number
  side: 'left' | 'right'
  /** The panel's blocks, drawn by the server. */
  children: ReactNode
}

/** How long the panel stays after a choice, so a change (light to dark) is seen. */
const AFTER_CHOICE_MS = 350

/**
 * A menu button whose panel holds any blocks (usually Menu rows). Native `<details>`, so it opens
 * before scripts load; they add closing on a click outside, on Escape and after a choice.
 */
export default function KitDropdown({ id, label, width, side, children }: KitDropdownProps) {
  // Hooks
  const boxRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const handleOutside = (event: PointerEvent) => {
      const box = boxRef.current
      if (box?.open && event.target instanceof Node && !box.contains(event.target)) box.open = false
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [])

  // Event handlers
  const handleKeyDown = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key !== 'Escape' || !boxRef.current?.open) return
    boxRef.current.open = false
    boxRef.current.querySelector('summary')?.focus()
  }
  const handleBlur = (event: FocusEvent<HTMLDetailsElement>) => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
      event.currentTarget.open = false
  }
  const handleChoice = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target as Element).closest('a, button')) return
    window.setTimeout(() => {
      if (boxRef.current) boxRef.current.open = false
    }, AFTER_CHOICE_MS)
  }

  // Render logic
  return (
    <details
      ref={boxRef}
      data-block-id={id}
      className={cx('group/drop', DROPDOWN.root)}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    >
      <summary
        aria-label={label}
        className={cx(
          HEADER_BUTTON,
          'group-open/drop:bg-(--foreground)! group-open/drop:text-(--background)!',
        )}
      >
        <Icon name="menu" size={18} />
        <span
          data-wishlist-count=""
          hidden
          suppressHydrationWarning
          aria-hidden="true"
          className={DROPDOWN.dot}
        />
      </summary>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: closes after a click on one of its links or buttons. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a key press on a link or button is a click too. */}
      <div
        onClick={handleChoice}
        className={cx(DROPDOWN.panel, side === 'left' ? DROPDOWN.left : DROPDOWN.right)}
        style={{ width: `${Math.max(160, Math.min(width || 264, 480)) / 16}rem` }}
      >
        {children}
      </div>
    </details>
  )
}
