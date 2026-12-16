'use client'

import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { BK } from '../blocks-theme/blocks-theme-styles'
import { TAB_OPEN_EVENT } from './tab-picked'

type KitTabRowProps = {
  id?: string | undefined
  label: string
  /** Shown from the start: as the open tab on a computer, as an open row on a phone. */
  first: boolean
  /** The tab's blocks, in one box. */
  children: ReactNode
}

/**
 * One tab of a group whose tabs become rows that open on a phone. On a computer the tab buttons
 * mark the panel on show (`data-active`); on a phone each row opens and closes, one open at a
 * time. A tab with nothing in it has no row.
 */
export default function KitTabRow({ id, label, first, children }: KitTabRowProps) {
  // Hooks
  const ref = useRef<HTMLDivElement>(null)
  const bodyId = useId()
  const [open, setOpen] = useState(first)

  useEffect(() => {
    const panel = ref.current
    const group = panel?.parentElement
    // Opening one, here or through a link, closes the others.
    const follow = (event: Event) => setOpen(event.target === panel)
    group?.addEventListener(TAB_OPEN_EVENT, follow)
    return () => group?.removeEventListener(TAB_OPEN_EVENT, follow)
  }, [])

  // Event handlers
  const handleToggle = () => {
    if (open) setOpen(false)
    else ref.current?.dispatchEvent(new Event(TAB_OPEN_EVENT, { bubbles: true }))
  }

  return (
    <div
      ref={ref}
      data-block-id={id}
      data-active={first ? '' : undefined}
      data-open={open ? '' : undefined}
      role="tabpanel"
      aria-label={label}
      className="group/tab max-[46.8125rem]:not-first:border-t max-[46.8125rem]:not-first:border-solid max-[46.8125rem]:not-first:border-(--border) has-[>div>div:empty]:hidden! min-[46.875rem]:not-data-active:hidden"
    >
      <h2 className="m-0! min-[46.875rem]:hidden">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={handleToggle}
          className={`flex w-full cursor-pointer items-center justify-between gap-4 border-0! bg-transparent! min-h-12! py-4! text-start font-(family-name:--font-heading)! text-sm! leading-[1.1]! font-medium! tracking-[0.01em]! text-(--foreground)! uppercase! ${BK.focus}`}
        >
          {label}
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-4 shrink-0 fill-none stroke-(--muted-foreground) stroke-2 transition-transform group-data-open/tab:rotate-180 group-data-open/tab:stroke-(--primary)"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </h2>
      <div
        id={bodyId}
        className="contents max-[46.8125rem]:[&>*]:pb-6 max-[46.8125rem]:not-group-data-open/tab:hidden"
      >
        {children}
      </div>
    </div>
  )
}
