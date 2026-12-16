/**
 * Two extra ways a group (or a section group) lays out its blocks, both off unless chosen, so a
 * group saved before them draws exactly as it did:
 * - `separator`: a dot or a thin line drawn in the gap between blocks of a row (Waimers' Ships
 *   today strip). Drawn as a pseudo-element on each block after the first, centred in the gap, so
 *   it takes no room and the blocks keep their places.
 *   `cells` shares the row out in equal cells with their own space inside and a hairline between,
 *   stacked under each other on a phone.
 * - `scrollOnPhone`: on a phone the row stays one line and scrolls sideways (no wrap, no stack,
 *   blocks keep their width, no scrollbar), the way imported themes show a strip of facts.
 * Kept whole here so Tailwind finds the classes (`*-styles.ts` is scanned). Pure.
 */
import type { CSSProperties } from 'react'
import { type SplitProps, splitClass } from './blocks-split-styles'

export type FlowProps = SplitProps & {
  separator?: 'none' | 'dot' | 'line' | 'cells' | undefined
  scrollOnPhone?: boolean | undefined
}

/** The separator classes on the flex box: every child but the first carries one in its gap. */
const SEPARATOR = {
  dot: "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-1/2 [&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] [&>*+*]:before:-translate-x-1/2 [&>*+*]:before:-translate-y-1/2 [&>*+*]:before:size-1 [&>*+*]:before:rounded-full [&>*+*]:before:bg-(--border) [&>*+*]:before:content-['']",
  line: "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-1/2 [&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] [&>*+*]:before:-translate-x-1/2 [&>*+*]:before:-translate-y-1/2 [&>*+*]:before:h-4 [&>*+*]:before:w-px [&>*+*]:before:bg-(--border) [&>*+*]:before:content-['']",
}
/** The same, only on tablet and up (a row that stacks into a column on a phone). */
const SEPARATOR_MD = {
  dot: "md:[&>*+*]:relative md:[&>*+*]:before:pointer-events-none md:[&>*+*]:before:absolute md:[&>*+*]:before:top-1/2 md:[&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] md:[&>*+*]:before:-translate-x-1/2 md:[&>*+*]:before:-translate-y-1/2 md:[&>*+*]:before:size-1 md:[&>*+*]:before:rounded-full md:[&>*+*]:before:bg-(--border) md:[&>*+*]:before:content-['']",
  line: "md:[&>*+*]:relative md:[&>*+*]:before:pointer-events-none md:[&>*+*]:before:absolute md:[&>*+*]:before:top-1/2 md:[&>*+*]:before:left-[calc(var(--bk-gap,0rem)/-2)] md:[&>*+*]:before:-translate-x-1/2 md:[&>*+*]:before:-translate-y-1/2 md:[&>*+*]:before:h-4 md:[&>*+*]:before:w-px md:[&>*+*]:before:bg-(--border) md:[&>*+*]:before:content-['']",
}

/**
 * Equal cells. The hairline is a shadow outside each cell's left edge, so the first one's is cut
 * off by the box; on a phone it runs under each cell. Their words are set alike whatever block
 * they come from (Text, Countdown, Product count).
 */
const CELLS = [
  'overflow-hidden rounded-[inherit] md:flex-wrap md:items-stretch! max-md:flex-col! max-md:items-stretch!',
  '[&>*]:px-4! [&>*]:py-3! md:[&>*]:flex-[1_1_14rem] md:[&>*]:px-5! md:[&>*]:py-[1.125rem]!',
  'max-md:[&>*]:shadow-[inset_0_-0.0625rem_0_var(--border)] md:[&>*]:shadow-[-0.0625rem_0_0_var(--border)]',
  'md:[&>[data-slot=group]]:flex [&>*]:items-center [&_[data-slot=icon]]:size-[1.125rem] [&_:is(p,[data-state])]:text-pretty',
  '[&_:is(p,[data-state])]:font-medium! [&_:is(p,[data-state])]:leading-normal! [&_:is(p,[data-state])]:text-sm! [&_:is(p,[data-state])]:text-(--foreground)! [&_:is(p,[data-state])]:whitespace-normal!',
].join(' ')

/** One scrolling line on a phone: no wrap, start-aligned, blocks keep their width, no scrollbar. */
const SCROLL_ON_PHONE =
  'max-md:flex-nowrap! max-md:justify-start! max-md:overflow-x-auto max-md:overscroll-x-contain max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden max-md:[&>*]:shrink-0'

/**
 * The extra classes and style for a flex box laid out as `direction` ('row', 'column' or
 * 'stacked': a row on tablet and up) with the given gap (already in rem). Nothing at all when
 * neither option is on.
 */
export function flowExtras(
  p: FlowProps,
  direction: 'row' | 'column' | 'stacked',
  gap: string | undefined,
): { className: string; style: CSSProperties } {
  const sep = p.separator === 'dot' || p.separator === 'line' ? p.separator : null
  const sepClass =
    sep && direction === 'row'
      ? SEPARATOR[sep]
      : sep && direction === 'stacked'
        ? SEPARATOR_MD[sep]
        : ''
  const className = [
    p.separator === 'cells' ? CELLS : '',
    sepClass,
    p.scrollOnPhone ? SCROLL_ON_PHONE : '',
    splitClass(p),
  ]
    .filter(Boolean)
    .join(' ')
  const style = sepClass ? ({ '--bk-gap': gap ?? '0rem' } as CSSProperties) : {}
  return { className, style }
}
