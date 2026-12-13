'use client'

import { useEffect, useRef, useState } from 'react'
import { cx } from '../../slot-types'
import { BK } from '../blocks-theme/blocks-theme-styles'

export type KitTabsControlsProps = {
  labels: string[]
  alignment: 'left' | 'center'
  look: 'pills' | 'underline'
}

const SHAPE = { pills: 'rounded-full px-4 py-2', underline: 'border-b-2 px-1 pb-2' }
const ON = {
  pills: 'border-0! bg-(--primary)! text-(--primary-foreground)!',
  underline: 'border-(--foreground)! bg-transparent! text-(--foreground)!',
}
const OFF = {
  pills: 'border-0! bg-(--muted)! text-(--foreground)!',
  underline: 'border-transparent! bg-transparent! text-(--muted-foreground)!',
}

/**
 * The buttons of a `KitTabs` group. The panels are the Tab blocks in the box right after this
 * row; choosing a button shows its panel and hides the rest (the server showed the first).
 */
export default function KitTabsControls({ labels, alignment, look }: KitTabsControlsProps) {
  // Hooks
  const [active, setActive] = useState(0)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const panels = ref.current?.nextElementSibling
    if (!panels) return
    panels.classList.remove('[&>*:not(:first-child)]:hidden')
    Array.from(panels.children).forEach((panel, i) => {
      ;(panel as HTMLElement).hidden = i !== active
    })
  }, [active])

  // Early returns
  if (labels.length < 2) return <div ref={ref} hidden />

  return (
    <div
      ref={ref}
      role="tablist"
      className={cx(
        'flex flex-wrap gap-2',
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
          onClick={() => setActive(i)}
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
