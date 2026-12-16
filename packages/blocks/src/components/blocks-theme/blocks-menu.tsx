import type { ReactNode } from 'react'
import { blocksThemeContent as copy } from '../../data/blocks-theme'
import { safeHref } from '../../slot-types'
import BlocksMenuBar from './blocks-menu-bar'
import BlocksMenuFold from './blocks-menu-fold'
import { MENU } from './blocks-menu-styles'
import { BK, menuView } from './blocks-theme-styles'

/** One menu link, with the links of its sub-menu when it has one. */
export type BlocksMenuLink = {
  label: string
  href: string
  links?: BlocksMenuLink[] | undefined
}
/** A store menu as the block draws it (`loadMenu`). */
export type BlocksMenuLinks = { title: string; links: BlocksMenuLink[] }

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
  /** The heading in spaced capitals. */
  capsHeading?: boolean | undefined
  /** On a phone only the heading shows, and opens the links. */
  foldOnPhone?: boolean | undefined
  /** Slightly smaller links. */
  smallLinks?: boolean | undefined
  /** A dot between the links of a row. */
  dots?: boolean | undefined
  /** The heading small and quiet, the links almost in the full text colour. */
  bright?: boolean | undefined
  /** Each link as tall as a finger on a phone. */
  tallLinks?: boolean | undefined
  /** Without the link that reopens the cookie choice (another menu has it). */
  noCookieLink?: boolean | undefined
  /** A row whose sub-menus open in panels across the bar, with products beside them if set. */
  panels?: { collection?: string | undefined } | undefined
}

/** The storefront's link that reopens the cookie choice (`lib/cookie-settings.ts`). */
const COOKIE_SETTINGS = '#cookie-settings'

/**
 * One of the store's menus (or links typed into the block, or the store's policies): as a footer
 * column (its heading, then its links), or as a row of links (a header's menu, with only a
 * heading the merchant typed).
 */
export default function BlocksMenu({
  id,
  heading,
  resolved,
  editing,
  layout,
  hideOnPhone,
  capsHeading,
  foldOnPhone,
  smallLinks,
  dots,
  bright,
  tallLinks,
  noCookieLink,
  panels,
}: BlocksMenuProps) {
  // Render logic
  const row = layout === 'row'
  const title = heading || (row ? '' : resolved?.title)
  const links = (resolved?.links ?? []).filter((l) => !noCookieLink || l.href !== COOKIE_SETTINGS)
  const view = menuView(links.length, editing === true)
  if (view === 'hidden') return null
  if (row && panels && view === 'links')
    return (
      <BlocksMenuBar
        id={id}
        label={resolved?.title ?? ''}
        links={links}
        preview={panels.collection ? { collection: panels.collection } : undefined}
        className={hideOnPhone ? 'max-md:hidden' : undefined}
      />
    )

  const look = bright ? MENU.bright : `${smallLinks ? MENU.small : 'text-sm'} ${MENU.link}`
  const tap = tallLinks ? ` ${MENU.tall}` : foldOnPhone ? ` ${MENU.foldedLink}` : ''
  const headingLook = bright ? MENU.brightHeading : capsHeading ? MENU.caps : ''
  const hint =
    view === 'hint' ? <p className={`text-sm ${BK.muted}`}>{copy.hints.pickMenu}</p> : null
  const list =
    view === 'links' ? (
      <ul
        className={`m-0 flex list-none p-0 ${row ? `flex-row flex-wrap ${dots ? MENU.dots : 'gap-6'}` : 'flex-col gap-3'}`}
      >
        {links.map((link) => (
          <li key={`${link.href}|${link.label}`}>
            <a href={safeHref(link.href) ?? '#'} className={`${look} ${BK.focus}${tap}`}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    ) : null

  return (
    <nav
      data-block-id={id}
      className={`${row ? 'flex flex-row flex-wrap items-center gap-6' : `flex min-w-[8rem] flex-col ${bright ? '' : capsHeading ? 'gap-3' : 'gap-4'}${foldOnPhone && !bright ? ' max-md:pb-3' : ''}`} ${hideOnPhone ? 'max-md:hidden' : ''}`.trim()}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {title && foldOnPhone && !row ? (
        <BlocksMenuFold heading={title} className={headingLook || MENU.heading} bright={bright}>
          {hint}
          {list}
        </BlocksMenuFold>
      ) : (
        <>
          {title ? (
            <p
              className={`${BK.heading} ${headingLook || 'text-sm font-medium'}${bright ? ` ${MENU.brightTitle}` : ''}`}
            >
              {title}
            </p>
          ) : null}
          {hint}
          {list}
        </>
      )}
    </nav>
  )
}
