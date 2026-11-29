'use client'

import { Search } from '@commerce/ui/icons'
import { type KeyboardEvent, useEffect, useRef } from 'react'

type ActionMenuSearchProps = {
  /** The placeholder and the box's accessible name ("Search actions"). */
  label: string
  value: string
  onChange: (value: string) => void
}

/** Keys the menu itself handles: moving into the list and closing. */
const MENU_KEYS = new Set(['ArrowDown', 'ArrowUp', 'Escape', 'Tab'])

/**
 * The search box at the top of a menu (Shopify's More actions): takes focus when the menu
 * opens and filters its items as you type. Letters stay in the box (the menu's own type-to-jump
 * would take them); the arrow keys move into the list.
 */
export default function ActionMenuSearch({ label, value, onChange }: ActionMenuSearchProps) {
  // Hooks
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    // The menu focuses its panel as it opens; the box takes focus right after.
    const frame = requestAnimationFrame(() => ref.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  // Event handlers
  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!MENU_KEYS.has(e.key)) e.stopPropagation()
  }

  // Render logic
  return (
    <div className="mb-1 flex h-8 items-center gap-2 rounded-md border border-input bg-background px-2.5 focus-within:border-ring">
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        ref={ref}
        type="text"
        value={value}
        placeholder={label}
        aria-label={label}
        autoComplete="off"
        className="h-full min-w-0 flex-1 bg-transparent text-caption font-normal outline-none placeholder:text-muted-foreground"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
      />
    </div>
  )
}
