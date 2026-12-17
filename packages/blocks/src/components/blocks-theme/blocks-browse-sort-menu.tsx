'use client'

import { type FocusEvent, type KeyboardEvent, type MouseEvent, useEffect, useRef } from 'react'
import { blocksBrowseContent as copy } from '../../data/blocks-theme-browse'
import Icon from '../icon'
import { SORT_MENU } from './blocks-listing-styles'
import { BK } from './blocks-theme-styles'

export type SortRow = { value: string; label: string; href: string }

type BlocksBrowseSortMenuProps = {
  rows: SortRow[]
  current: string
  /** In the editor a choice never navigates. */
  editing: boolean
}

/**
 * Sort by as a menu: a button with the order in force and a list of links under it. A native
 * `<details>`, so it works before scripts load; they add arrow keys, Escape, closing on a click
 * outside, and opening towards the left near the window's right edge.
 */
export default function BlocksBrowseSortMenu({
  rows,
  current,
  editing,
}: BlocksBrowseSortMenuProps) {
  // Hooks
  const box = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (box.current?.open && !box.current.contains(e.target as Node)) box.current.open = false
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [])

  // Event handlers
  const handleToggle = () => {
    const menu = box.current
    if (!menu) return
    menu.removeAttribute('data-end')
    const right = menu.lastElementChild?.getBoundingClientRect().right ?? 0
    if (menu.open && right > document.documentElement.clientWidth - 8)
      menu.setAttribute('data-end', '')
  }
  const handleKeyDown = (e: KeyboardEvent<HTMLDetailsElement>) => {
    const menu = box.current
    if (!menu) return
    if (e.key === 'Escape' && menu.open) {
      menu.open = false
      menu.querySelector('summary')?.focus()
      return
    }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step === 0) return
    e.preventDefault()
    menu.open = true
    const links = [...menu.querySelectorAll('a')]
    const at = links.indexOf(document.activeElement as HTMLAnchorElement)
    const start = links.findIndex((a) => a.getAttribute('aria-current') === 'true')
    const next = at < 0 ? Math.max(0, start) : (at + step + links.length) % links.length
    links[next]?.focus()
  }
  const handleBlur = (e: FocusEvent<HTMLDetailsElement>) => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
  }
  const handleChoice = (e: MouseEvent<HTMLAnchorElement>) => {
    if (editing) e.preventDefault()
    if (box.current) box.current.open = false
  }

  // Render logic
  const label = rows.find((r) => r.value === current)?.label ?? ''

  return (
    <details
      ref={box}
      className={SORT_MENU.root}
      data-slot="sort-menu"
      onToggle={handleToggle}
      onKeyDown={handleKeyDown}
      onBlur={handleBlur}
    >
      <summary className={`${SORT_MENU.button} ${BK.focus}`}>
        <span className={SORT_MENU.label}>{copy.ui.sortBy}</span>
        <span className={SORT_MENU.value}>{label}</span>
        <span aria-hidden className={SORT_MENU.chevron}>
          <Icon name="chevron-down" size={14} />
        </span>
      </summary>
      <ul className={SORT_MENU.list}>
        {rows.map((r) => (
          <li key={r.value}>
            <a
              href={r.href}
              rel="nofollow"
              aria-current={r.value === current ? 'true' : undefined}
              className={`${SORT_MENU.row} ${BK.focus}`}
              onClick={handleChoice}
            >
              {r.label}
              {r.value === current ? <Icon name="check" size={14} /> : null}
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}
