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
  /** `row`: the links side by side (a header's menu); `column` (default): a footer column. */
  layout?: 'column' | 'row' | undefined
  /** Hidden below tablet width (the header's phone drawer shows the links there). */
  hideOnPhone?: boolean | undefined
}

/**
 * One of the store's menus: as a footer column (its heading, then its links), or as a row of
 * links (a header's menu, with only a heading the merchant typed).
 */
export default function BlocksMenu({
  id,
  heading,
  resolved,
  editing,
  layout,
  hideOnPhone,
}: BlocksMenuProps) {
  // Render logic
  const row = layout === 'row'
  const title = heading || (row ? '' : resolved?.title)
  const links = resolved?.links ?? []
  const view = menuView(links.length, editing === true)
  if (view === 'hidden') return null

  return (
    <nav
      data-block-id={id}
      className={`${row ? 'flex flex-row flex-wrap items-center gap-6' : 'flex min-w-[8rem] flex-col gap-4'} ${hideOnPhone ? 'max-md:hidden' : ''}`.trim()}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {title ? <p className={`${BK.heading} text-sm font-medium`}>{title}</p> : null}
      {view === 'hint' ? <p className={`text-sm ${BK.muted}`}>{copy.hints.pickMenu}</p> : null}
      {view === 'links' ? (
        <ul
          className={`m-0 flex list-none p-0 ${row ? 'flex-row flex-wrap gap-6' : 'flex-col gap-3'}`}
        >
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
