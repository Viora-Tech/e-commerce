'use client'

import { useEffect, useRef, useState } from 'react'
import { headingType } from '../blocks-theme/blocks-look-styles'
import { namesBetween, TAB_PICKED_EVENT, type TabPicked, tabScope } from './tab-picked'

type KitTabsHeadingProps = {
  id?: string | undefined
  /** What it says until the shopper picks a tab. */
  text: string
  /** Big and tight (`tight`, `tightLarge`); without one, the theme's Heading 2. */
  look?: string | undefined
  alignment?: 'left' | 'center' | undefined
}

/** Longer for a tab further away, and never slower than three quarters of a second. */
const duration = (names: number) => Math.min(760, 260 + 130 * (names - 1))

/**
 * A heading over a Tabs group in the same section. It keeps its own words until a tab is picked,
 * then rolls through the tab names to the chosen one, like a counter. With reduced motion (or no
 * script) it just changes.
 */
export default function KitTabsHeading({ id, text, look, alignment }: KitTabsHeadingProps) {
  // Hooks
  const ref = useRef<HTMLHeadingElement>(null)
  const reel = useRef<HTMLSpanElement>(null)
  const [names, setNames] = useState<string[]>([])

  useEffect(() => {
    const scope = tabScope(ref.current)
    const picked = (event: Event) =>
      setNames(namesBetween((event as CustomEvent<TabPicked>).detail))
    scope?.addEventListener(TAB_PICKED_EVENT, picked)
    return () => scope?.removeEventListener(TAB_PICKED_EVENT, picked)
  }, [])

  useEffect(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (names.length < 2 || still) return
    const roll = reel.current?.animate(
      [{ transform: 'translateY(0)' }, { transform: `translateY(-${names.length - 1}lh)` }],
      { duration: duration(names.length), easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' },
    )
    return () => roll?.cancel()
  }, [names])

  // Early returns
  if (!text) return null

  // Render logic
  const shown = names.at(-1) ?? text
  const rolling = names.length > 1

  return (
    <h2
      ref={ref}
      data-block-id={id}
      // An imported theme's reveal script wraps a heading's words, which then no longer swap here.
      data-heading-no-mask=""
      className={`${headingType('h2', look)} w-full overflow-hidden ${look ? '-mb-[0.15em]! pb-[0.15em]! [&]:leading-[1.2]!' : ''} ${alignment === 'left' ? 'text-left' : 'text-center'}`}
    >
      <span className={rolling ? 'sr-only' : undefined}>{shown}</span>
      {rolling ? (
        <span aria-hidden="true" className="block h-[1lh] overflow-hidden">
          <span
            ref={reel}
            className="block"
            style={{ transform: `translateY(-${names.length - 1}lh)` }}
          >
            {names.map((name, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: names in passing order; two tabs may share one.
              <span key={i} className="block h-[1lh] whitespace-nowrap">
                {name}
              </span>
            ))}
          </span>
        </span>
      ) : null}
    </h2>
  )
}
