/** SOURCE OF TRUTH: arrow keys in the Layers list (frame 78) — WHAT: Up and Down move between the rows on screen, Right opens a row, Left closes it; Enter is the row's own button / WHY: rows sit in three groups and in slots at any depth, so the order is read from the page, not from the tree's data. Rows mark themselves: `data-layer-row` on the row, `data-layer-select` on its button, `data-layer-toggle` on its chevron. */
import type { KeyboardEvent } from 'react'

export function handleLayerKeys(e: KeyboardEvent<HTMLElement>): void {
  // Alt + arrows move the section itself (`CustomizeHotkeys`).
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  const at = e.target as HTMLElement
  if (!at.hasAttribute('data-layer-select')) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-layer-select]')]
    e.preventDefault()
    rows[rows.indexOf(at) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    return
  }
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
  e.preventDefault()
  const toggle = at.closest('[data-layer-row]')?.querySelector<HTMLElement>('[data-layer-toggle]')
  const open = toggle?.getAttribute('aria-expanded') === 'true'
  if (toggle && open === (e.key === 'ArrowLeft')) toggle.click()
}
