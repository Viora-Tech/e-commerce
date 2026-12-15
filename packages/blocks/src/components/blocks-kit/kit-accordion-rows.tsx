'use client'

import { type ReactNode, useEffect, useRef } from 'react'

type KitAccordionRowsProps = {
  blockId?: string | undefined
  /** Opening a row closes the open one. */
  single: boolean
  children: ReactNode
}

/**
 * An accordion's rows. `single` gives its rows one shared `name`, the browser's own way to keep
 * one `<details>` open at a time; the rows are blocks of their own, so they cannot name themselves.
 */
export default function KitAccordionRows({ blockId, single, children }: KitAccordionRowsProps) {
  // Hooks
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return
    const rows = [...root.querySelectorAll('details')].filter(
      (row) => row.parentElement?.closest('[data-kit-accordion]') === root,
    )
    const name = `accordion-${Math.random().toString(36).slice(2)}`
    for (const row of rows) {
      if (single) row.name = name
      else row.removeAttribute('name')
    }
  }, [single])

  return (
    <div ref={ref} data-block-id={blockId} data-kit-accordion="">
      {children}
    </div>
  )
}
