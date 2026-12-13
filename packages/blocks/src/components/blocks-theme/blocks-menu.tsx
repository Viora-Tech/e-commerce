import type { ReactNode } from 'react'
import { safeHref } from '../../slot-types'
import { BK } from './blocks-theme-styles'

/** A store menu as the block draws it: its links, flat (`loadMenu`). */
export type BlocksMenuLinks = { title: string; links: { label: string; href: string }[] }

export type BlocksMenuProps = {
  id?: string | undefined
  /** The column's heading; empty shows the menu's own name. */
  heading: ReactNode
  /** The picked menu, filled from the store when the page is drawn; null when it is gone. */
  resolved?: BlocksMenuLinks | null | undefined
}

/** One of the store's menus as a footer column: its heading, then its links. */
export default function BlocksMenu({ id, heading, resolved }: BlocksMenuProps) {
  // Render logic
  const title = heading || resolved?.title
  const links = resolved?.links ?? []
  if (!title && links.length === 0) return null

  return (
    <nav
      data-block-id={id}
      className="flex min-w-[8rem] flex-col gap-4"
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {title ? <p className={`${BK.heading} text-sm font-medium`}>{title}</p> : null}
      {links.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {links.map((link) => (
            <li key={`${link.href}|${link.label}`}>
              <a href={safeHref(link.href) ?? '#'} className={`text-sm ${BK.link} ${BK.focus}`}>
                {link.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </nav>
  )
}
