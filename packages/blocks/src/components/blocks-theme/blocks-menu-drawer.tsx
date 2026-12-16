'use client'

import { type MouseEvent, type ReactNode, useRef, useState } from 'react'
import { blocksThemeContent as base } from '../../data/blocks-theme'
import { blocksSectionsContent as copy } from '../../data/blocks-theme-sections'
import { cx, safeHref } from '../../slot-types'
import Icon from '../icon'
import { FLOAT } from './blocks-header-float-styles'
import { DRAWER, HEADER_BUTTON } from './blocks-header-styles'
import type { BlocksMenuLinks } from './blocks-menu'
import { menuView } from './blocks-theme-styles'

type BlocksMenuDrawerProps = {
  id?: string | undefined
  resolved?: BlocksMenuLinks | null | undefined
  editing?: boolean | undefined
  /** A first row that opens the shopper's account. */
  account?: boolean | undefined
  /** Shown on tablets too, not only on phones. */
  upToTablet?: boolean | undefined
  /** Blocks beside the close button (a logo). */
  head?: ReactNode
  /** Blocks at the bottom (a country picker). */
  foot?: ReactNode
}

/**
 * The header's menu on a small screen, as rows with lines between: a button that opens a drawer
 * from the left, where an item with a sub-menu opens its links in place.
 */
export default function BlocksMenuDrawer({
  id,
  resolved,
  editing,
  account,
  upToTablet,
  head,
  foot,
}: BlocksMenuDrawerProps) {
  // Hooks
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)

  // Event handlers
  const handleOpen = () => {
    dialogRef.current?.showModal()
    setOpen(true)
  }
  const handleClose = () => dialogRef.current?.close()
  const handleClosed = () => setOpen(false)
  // The dialog's own box is the drawer: a click that lands on it and beyond its edges is the backdrop.
  const handleBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const { clientX: x, clientY: y } = event
    const beyond = x < box.left || x > box.right || y < box.top || y > box.bottom
    if (event.target === event.currentTarget && beyond) handleClose()
  }

  // Render logic
  const links = resolved?.links ?? []

  // Early returns
  if (menuView(links.length, editing === true) === 'hidden') return null

  return (
    <div data-block-id={id} className={upToTablet ? 'lg:hidden' : 'md:hidden'}>
      <button
        type="button"
        onClick={handleOpen}
        aria-label={copy.icons.openMenu}
        aria-expanded={open}
        className={cx(HEADER_BUTTON, 'size-10!')}
      >
        <Icon name="menu" size={21} />
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape already closes a modal dialog. */}
      <dialog
        ref={dialogRef}
        // The theme editor opens it for a block picked inside it.
        data-bk-drawer=""
        aria-label={resolved?.title || base.labels.BlocksMenu}
        onClose={handleClosed}
        onClick={handleBackdrop}
        className={DRAWER.dialog}
      >
        <div className={DRAWER.head}>
          <div>{head}</div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={copy.icons.closeMenu}
            className={cx(HEADER_BUTTON, FLOAT.close)}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <ul className={DRAWER.list}>
          {account ? (
            <li>
              <a href="/account" className={DRAWER.row}>
                {copy.icons.account}
              </a>
            </li>
          ) : null}
          {links.map((link) => (
            <li key={`${link.href}|${link.label}`}>
              {link.links?.length ? (
                <details className="group/row">
                  <summary className={cx(DRAWER.row, 'group-open/row:[&>svg]:rotate-180')}>
                    {link.label}
                    <Icon name="chevron-down" size={16} />
                  </summary>
                  <ul className={DRAWER.subs}>
                    {link.links.map((child) => (
                      <li key={`${child.href}|${child.label}`}>
                        <a href={safeHref(child.href) ?? '#'} className={DRAWER.sub}>
                          {child.label}
                        </a>
                        {child.links?.length ? (
                          <ul className={cx(DRAWER.subs, 'pt-3!')}>
                            {child.links.map((leaf) => (
                              <li key={`${leaf.href}|${leaf.label}`}>
                                <a href={safeHref(leaf.href) ?? '#'} className={DRAWER.sub}>
                                  {leaf.label}
                                </a>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : (
                <a href={safeHref(link.href) ?? '#'} className={DRAWER.row}>
                  {link.label}
                </a>
              )}
            </li>
          ))}
        </ul>
        {foot ? <div className={DRAWER.foot}>{foot}</div> : null}
      </dialog>
    </div>
  )
}
