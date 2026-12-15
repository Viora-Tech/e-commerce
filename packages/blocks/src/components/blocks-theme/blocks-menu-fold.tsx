'use client'

import { type ReactNode, useId, useState } from 'react'
import Icon from '../icon'
import { MENU } from './blocks-menu-styles'
import { BK } from './blocks-theme-styles'

type BlocksMenuFoldProps = {
  heading: ReactNode
  /** The heading's type. */
  className: string
  children: ReactNode
}

/**
 * A footer column's heading and links: on a phone the heading is a button that opens the links,
 * so a long footer stays short; from a tablet up both simply show.
 */
export default function BlocksMenuFold({ heading, className, children }: BlocksMenuFoldProps) {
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
        className={`${MENU.foldButton} ${BK.heading} ${className} ${BK.focus}`}
      >
        {heading}
        <span className={`${MENU.foldChevron} ${open ? 'rotate-180' : ''}`}>
          <Icon name="chevron-down" size={16} />
        </span>
      </button>
      <p className={`${BK.heading} ${className} max-md:hidden`}>{heading}</p>
      <div id={listId} className={open ? '' : 'max-md:hidden'}>
        {children}
      </div>
    </>
  )
}
