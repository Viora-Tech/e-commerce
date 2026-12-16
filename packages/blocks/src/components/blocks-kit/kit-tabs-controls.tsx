'use client'

import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'
import { PIECE_READY_EVENT } from './later'
import { TAB_PICKED_EVENT, type TabPicked, tabScope } from './tab-picked'

export type KitTabsControlsProps = {
  labels: string[]
  alignment: 'left' | 'center'
  look: 'pills' | 'underline' | 'outline'
  /** The chosen tab's cards rise in one after the other. */
  enter?: boolean | undefined
  /** Off: no tab is open until the shopper picks one. */
  openFirst?: boolean | undefined
}

const SHAPE = {
  pills: 'rounded-full px-4 py-2',
  underline: 'border-b-2 px-1 pb-2',
  outline:
    'relative shrink-0 rounded-full! border! border-solid! px-6! py-3! font-(family-name:--font-heading)! text-sm! leading-normal! font-semibold! tracking-[0.01em]! whitespace-nowrap',
}
const ON = {
  pills: 'border-0! bg-(--primary)! text-(--primary-foreground)!',
  underline: 'border-(--foreground)! bg-transparent! text-(--foreground)!',
  outline: 'border-(--foreground)! bg-(--foreground)! text-(--background)!',
}
const OFF = {
  pills: 'border-0! bg-(--muted)! text-(--foreground)!',
  underline: 'border-transparent! bg-transparent! text-(--muted-foreground)!',
  outline:
    'border-(--border)! bg-transparent! text-(--foreground)! hover:border-(--foreground)! hover:bg-(--foreground)! hover:text-(--background)!',
}
/** Outlined tabs sit on one line that scrolls sideways on a phone; the others wrap. */
const ROW = {
  wrap: 'flex flex-wrap gap-2',
  line: 'flex gap-2 py-1 max-md:justify-start! max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden',
}

const MOVES: Record<string, (i: number, n: number) => number> = {
  ArrowRight: (i, n) => (i + 1) % n,
  ArrowLeft: (i, n) => (i - 1 + n) % n,
  Home: () => 0,
  End: (_, n) => n - 1,
}

const stillMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The panel's cards rise and fade in, left to right. */
const raiseCards = (panel: Element | undefined) => {
  const cards = panel?.querySelectorAll('[data-slot="product-grid"] > *') ?? []
  cards.forEach((card, i) => {
    card.animate(
      [
        { opacity: 0, transform: 'translateY(2.75rem) scale(0.96)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        duration: 1300,
        delay: Math.min(i, 7) * 160,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'backwards',
      },
    )
  })
}

/**
 * The buttons of a `KitTabs` group. The panels are the Tab blocks in the box right after this
 * row; choosing a button shows its panel and hides the rest (the server showed the first). Arrow
 * keys move between tabs, and a Tabs heading in the same section hears which one was picked.
 */
export default function KitTabsControls({
  labels,
  alignment,
  look,
  enter = false,
  openFirst = true,
}: KitTabsControlsProps) {
  // Hooks
  const [active, setActive] = useState(openFirst ? 0 : -1)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const panels = ref.current?.nextElementSibling
    if (!panels) return
    panels.classList.remove('[&>*:not(:first-child)]:hidden', '[&>*]:hidden')
    Array.from(panels.children).forEach((panel, i) => {
      ;(panel as HTMLElement).hidden = i !== active
    })
  }, [active])

  // Event handlers
  const handlePick = (to: number) => {
    if (to === active) return
    const row = ref.current
    const detail: TabPicked = { labels, from: Math.max(0, active), to }
    tabScope(row)?.dispatchEvent(new CustomEvent(TAB_PICKED_EVENT, { detail }))
    const moving = !stillMotion()
    const before = row?.children[active]?.getBoundingClientRect()
    const panels = row?.nextElementSibling?.children
    const panel = panels?.[to] as HTMLElement | undefined
    // Not in the page yet: it stands as tall as the tab before it, so nothing below moves.
    const waiting = panel?.dataset.kitLater === 'waiting'
    if (panel && waiting) {
      const shown = panels?.[active] as HTMLElement | undefined
      panel.style.minHeight = `${(shown?.offsetHeight ?? 0) / 16}rem`
      if (enter && moving)
        panel.addEventListener(PIECE_READY_EVENT, () => raiseCards(panel), { once: true })
    }
    setActive(to)
    // After the panel and the button have changed: the fill slides over and the cards come in.
    requestAnimationFrame(() => {
      const button = row?.children[to]
      const after = button?.getBoundingClientRect()
      button?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      if (!moving) return
      if (look === 'outline' && before && after)
        button?.animate(
          [{ transform: `translateX(${Math.sign(before.left - after.left) * 0.75}rem)` }, {}],
          { duration: 420, easing: 'cubic-bezier(0.3, 1.25, 0.5, 1)' },
        )
      if (enter && !waiting) raiseCards(panel)
    })
  }
  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const move = MOVES[event.key]
    if (!move) return
    event.preventDefault()
    const to = move(Math.max(0, active), labels.length)
    handlePick(to)
    ;(ref.current?.children[to] as HTMLElement | undefined)?.focus()
  }

  // Early returns
  if (labels.length < 2) return <div ref={ref} hidden />

  // Render logic
  return (
    <div
      ref={ref}
      role="tablist"
      onKeyDown={handleKey}
      className={cx(
        look === 'outline' ? ROW.line : ROW.wrap,
        alignment === 'center' ? 'justify-center' : 'justify-start',
      )}
    >
      {labels.map((label, i) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: tabs are in order and labels may repeat.
          key={i}
          type="button"
          role="tab"
          aria-selected={i === active}
          tabIndex={i === Math.max(0, active) ? 0 : -1}
          onClick={() => handlePick(i)}
          className={cx(
            SHAPE[look] ?? SHAPE.pills,
            'cursor-pointer font-(family-name:--font-heading) text-sm transition-colors',
            BK.focus,
            i === active ? (ON[look] ?? ON.pills) : (OFF[look] ?? OFF.pills),
          )}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
