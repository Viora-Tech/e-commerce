import type { ReactNode } from 'react'
import { blocksThemeContent as copy } from '../../data/blocks-theme'
import { safeHref } from '../../slot-types'
import { BK, menuView } from './blocks-theme-styles'

/** A store menu as the block draws it: its links, flat (`loadMenu`). */
export type BlocksMenuLinks = { title: string; links: { label: string; href: string }[] }

export type BlocksMenuProps = {
  id?: string | undefined
  /** The column's heading; empty shows the menu's own name. */
  heading: ReactNode
  /** The picked menu, filled from the store when the page is drawn; null when it is gone. */
  resolved?: BlocksMenuLinks | null | undefined
  /** In the theme editor: a menu with no links shows a hint instead of disappearing. */
  editing?: boolean | undefined
}

/** One of the store's menus as a footer column: its heading, then its links. */
export default function BlocksMenu({ id, heading, resolved, editing }: BlocksMenuProps) {
  // Render logic
  const title = heading || resolved?.title
  const links = resolved?.links ?? []
  const view = menuView(links.length, editing === true)
  if (view === 'hidden') return null

  return (
    <nav
      data-block-id={id}
      className="flex min-w-[8rem] flex-col gap-4"
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {title ? <p className={`${BK.heading} text-sm font-medium`}>{title}</p> : null}
      {view === 'hint' ? <p className={`text-sm ${BK.muted}`}>{copy.hints.pickMenu}</p> : null}
      {view === 'links' ? (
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
