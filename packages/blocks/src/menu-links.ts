import type { BlocksMenuLink } from './components/blocks-theme/blocks-menu'
import type { NavLink } from './types'

/** A store menu's links as the Menu blocks take them, sub-menus kept only where there are any. */
export const toMenuLinks = (links: readonly NavLink[]): BlocksMenuLink[] =>
  links.map(({ label, href, children }) => ({
    label,
    href,
    ...(children?.length ? { links: toMenuLinks(children) } : {}),
  }))
