import { cn } from '@commerce/ui/lib/utils'

type MenuTreeLinesProps = {
  /** The row's level: 0 draws nothing, 1 and 2 draw the lines back to each parent. */
  depth: number
  /** The last row of a group (its "Add menu item to …" row): the own-level line stops halfway. */
  last?: boolean
}

/**
 * Shopify's connecting lines: a hairline down from each parent and a 1.875rem tick into every
 * child card. They start 0.25rem above the row, through the gap to the card above.
 */
const LINE_LEFT = ['', 'left-[1.125rem]', 'left-[4.125rem]'] as const

export default function MenuTreeLines({ depth, last = false }: MenuTreeLinesProps) {
  // Render logic
  const levels = Array.from({ length: Math.min(depth, LINE_LEFT.length - 1) }, (_, i) => i + 1)

  return (
    <>
      {levels.map((level) => {
        const own = level === depth
        return (
          <span
            key={level}
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute -top-1 w-px bg-line',
              LINE_LEFT[level],
              own && last ? 'h-[calc(50%+0.25rem)]' : 'bottom-0',
            )}
          />
        )
      })}
      {depth > 0 ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute top-1/2 h-px w-[1.875rem] bg-line',
            LINE_LEFT[Math.min(depth, LINE_LEFT.length - 1)],
          )}
        />
      ) : null}
    </>
  )
}
