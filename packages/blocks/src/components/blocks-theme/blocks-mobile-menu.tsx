'use client'

import { useEffect, useId, useState } from 'react'
import { blocksThemeContent as base } from '../../data/blocks-theme'
import { blocksSectionsContent as copy } from '../../data/blocks-theme-sections'
import { safeHref } from '../../slot-types'
import Icon from '../icon'
import type { BlocksMenuLinks } from './blocks-menu'
import { BK, menuView } from './blocks-theme-styles'

export type BlocksMobileMenuProps = {
  id?: string | undefined
  /** The picked menu, filled from the store when the page is drawn. */
  resolved?: BlocksMenuLinks | null | undefined
  /** In the theme editor: no links shows a hint in the drawer instead of hiding the button. */
  editing?: boolean | undefined
}

const ICON_BUTTON = `inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! hover:bg-(--muted)! ${BK.focus}`

/**
 * The header's menu on a phone: a button (hidden from tablet up) that opens a drawer from the
 * left with the picked menu's links. Escape or the backdrop closes it.
 */
export default function BlocksMobileMenu({ id, resolved, editing }: BlocksMobileMenuProps) {
  // Hooks
  const [open, setOpen] = useState(false)
  const titleId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  // Event handlers
  const handleOpen = () => setOpen(true)
  const handleClose = () => setOpen(false)

  // Render logic
  const links = resolved?.links ?? []
  const view = menuView(links.length, editing === true)
  if (view === 'hidden') return null

  return (
    <div data-block-id={id} className="md:hidden">
      <button
        type="button"
        onClick={handleOpen}
        aria-label={copy.icons.openMenu}
        aria-expanded={open}
        className={ICON_BUTTON}
      >
        <Icon name="menu" size={20} />
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal aria-labelledby={titleId}>
          <button
            type="button"
            aria-label={copy.icons.closeMenu}
            onClick={handleClose}
            className="absolute inset-0 cursor-default border-0! bg-black/40!"
          />
          <nav className="relative flex h-full w-[85%] max-w-[20rem] flex-col gap-6 overflow-y-auto bg-(--background) p-5 text-(--foreground) shadow-xl">
            <div className="flex items-center justify-between">
              <p id={titleId} className={`${BK.heading} text-base`}>
                {resolved?.title || base.labels.BlocksMenu}
              </p>
              <button
                type="button"
                onClick={handleClose}
                aria-label={copy.icons.closeMenu}
                className={ICON_BUTTON}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            {view === 'hint' ? (
              <p className={`text-sm ${BK.muted}`}>{base.hints.pickMenu}</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {links.map((link) => (
                  <li key={`${link.href}|${link.label}`}>
                    <a
                      href={safeHref(link.href) ?? '#'}
                      onClick={handleClose}
                      className={`block rounded-(--radius) px-2 py-2.5 text-base text-(--foreground)! no-underline hover:bg-(--muted) ${BK.focus}`}
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </nav>
        </div>
      ) : null}
    </div>
  )
}
