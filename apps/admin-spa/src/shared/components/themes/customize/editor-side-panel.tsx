import { cn } from '@commerce/ui/lib/utils'
import type { ReactNode } from 'react'
import { CHROME_PANEL } from '@/lib/customize-chrome'

type EditorSidePanelProps = {
  side: 'left' | 'right'
  open: boolean
  children: ReactNode
}

/**
 * Side panels close by narrowing to nothing (the canvas grows into the room, like a drawer)
 * while their content fades and drifts toward the edge, instead of vanishing in one frame.
 * Width is the one layout property animated here: there is no transform that hands the space
 * back to the canvas.
 */
const SLIDE =
  'transition-[width] duration-[var(--duration-modal)] ease-drawer motion-reduce:transition-none'
const CONTENT =
  'flex min-h-0 flex-1 flex-col transition-[opacity,transform] duration-[var(--duration-popover)] ease-out motion-reduce:transition-none'

/**
 * Each side's width, edge and, on a small window (frame 81), how it lies over the canvas with a
 * shadow instead of squeezing it: the right panel under 1366px, the left one under 1024px.
 */
const SIDES = {
  left: {
    width: 'w-[19rem]',
    open: 'border-r border-border max-lg:shadow-[0.75rem_0_1.5rem_-0.75rem_rgb(0_0_0/0.3)]',
    over: 'max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-30',
    away: '-translate-x-3 opacity-0',
  },
  right: {
    width: 'w-[21.25rem]',
    open: 'border-l border-border max-[85.375rem]:shadow-[-0.75rem_0_1.5rem_-0.75rem_rgb(0_0_0/0.3)]',
    over: 'max-[85.375rem]:absolute max-[85.375rem]:inset-y-0 max-[85.375rem]:right-0 max-[85.375rem]:z-30',
    away: 'translate-x-3 opacity-0',
  },
}

/** The editor's left panel (Layers, Theme settings, App embeds) or right panel (settings). */
export default function EditorSidePanel({ side, open, children }: EditorSidePanelProps) {
  // Render logic
  const look = SIDES[side]
  return (
    <aside
      inert={!open}
      aria-hidden={!open}
      data-inspector={side === 'right' ? '' : undefined}
      data-tip={side === 'right' ? 'settings' : 'sections'}
      className={cn(CHROME_PANEL, SLIDE, look.over, open ? cn(look.width, look.open) : 'w-0')}
    >
      <div className={cn(CONTENT, look.width, !open && look.away)}>{children}</div>
    </aside>
  )
}
