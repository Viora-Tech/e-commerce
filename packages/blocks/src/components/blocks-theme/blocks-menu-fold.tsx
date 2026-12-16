'use client'

import { type ReactNode, useId, useState } from 'react'
import Icon from '../icon'
import { MENU } from './blocks-menu-styles'
import { BK } from './blocks-theme-styles'

type BlocksMenuFoldProps = {
  heading: ReactNode
  /** The heading's type. */
  className: string
  /** Taller, with the links right under it. */
  bright?: boolean | undefined
  children: ReactNode
}

/**
 * A footer column's heading and links: on a phone the heading is a button that opens the links,
 * so a long footer stays short; from a tablet up both simply show.
 */
export default function BlocksMenuFold({
  heading,
  className,
  bright,
  children,
}: BlocksMenuFoldProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const listId = useId()

  // Event handlers
  const handleToggle = () => setOpen((v) => !v)

  // Render logic
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={handleToggle}
        className={`${MENU.foldButton} ${BK.heading} ${className} ${BK.focus}${bright ? ' min-h-11' : ''}`}
      >
        {heading}
        <span className={`${MENU.foldChevron} ${open ? 'rotate-180' : ''}`}>
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      <p
        className={`${BK.heading} ${className}${bright ? ` ${MENU.brightTitle}` : ''} max-md:hidden`}
      >
        {heading}
      </p>
      <div id={listId} className={open ? (bright ? 'max-md:pt-3' : '') : 'max-md:hidden'}>
        {children}
      </div>
    </>
  )
}
