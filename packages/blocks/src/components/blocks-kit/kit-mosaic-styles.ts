/**
 * Mosaic (`KitMosaic`, `KitTile`): the class strings, kept whole here so Tailwind finds them. A
 * four-column grid on a computer, two on a tablet, one on a phone; every tile picks its own size
 * and later small tiles fill the holes a big one leaves.
 */
export const MOSAIC = {
  /**
   * Every tile black with a panel's corners, its words big and roomy, rising a little. A long word
   * may run into the tile's side space: base.css clips headings, here only up and down. The size
   * also stops at a share of the tile's own width (`cqi`), so "ACCESSORIES" fits a narrow tile.
   */
  black:
    '[&_[data-slot=tile]]:[container-type:inline-size] [&_[data-slot=tile]]:rounded-[calc(var(--radius)*2)] [&_[data-slot=tile]]:bg-black [&_.kit-tile-words]:p-[clamp(1.25rem,2.5vw,2.25rem)] motion-safe:[&_.kit-tile-words]:transition-transform motion-safe:[&_.kit-tile-words]:duration-300 motion-safe:[&_[data-slot=tile]:hover_.kit-tile-words]:-translate-y-1 [&_[data-slot=tile]_:is(h1,h2,h3)]:text-[min(11cqi,clamp(1.75rem,1.2rem+2.2vw,3.5rem))]! [&_[data-slot=tile]_:is(h1,h2,h3)]:tracking-[-0.03em]! [&_[data-slot=tile]_:is(h1,h2,h3)]:overflow-x-visible!',
  grid: 'grid w-full grid-cols-1 gap-(--km-gap) md:auto-rows-[calc(var(--km-row)*0.8667)] md:grid-flow-row-dense md:grid-cols-2 lg:auto-rows-[var(--km-row)] lg:grid-cols-4',
  tile: 'group/tile relative block aspect-[4/3] min-w-0 overflow-hidden rounded-(--radius) border border-solid border-(--border) bg-(--muted) text-inherit no-underline transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-(--primary) md:aspect-auto',
  linked: 'hover:border-(--foreground)',
  size: {
    small: '',
    wide: 'md:col-span-2',
    tall: 'md:row-span-2',
    large: 'md:col-span-2 md:row-span-2',
  },
  media:
    'absolute inset-0 motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-(--ease-out) [a:hover>&]:scale-[1.04] [a:focus-visible>&]:scale-[1.04]',
  cover: 'absolute inset-0 size-full object-cover',
  whole: 'absolute inset-0 size-full object-contain p-8',
  /** The words over the picture, with a shade that starts a little above them. */
  words:
    'kit-tile-words absolute inset-x-0 bottom-0 z-[1] flex flex-col gap-1 p-6 before:pointer-events-none before:absolute before:inset-x-0 before:-top-10 before:bottom-0 before:-z-[1] empty:hidden',
  bigTitle:
    '[&_:is(h1,h2,h3,h4,h5,h6)]:text-[clamp(1.25rem,2.2vw,1.875rem)]! [&_:is(h1,h2,h3,h4,h5,h6)]:leading-[1.1]! [&_:is(h1,h2,h3,h4,h5,h6)]:font-bold! [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-[-0.01em]! [&_:is(h1,h2,h3,h4,h5,h6)]:text-balance',
  shade: {
    dark: 'before:bg-linear-to-t before:from-black/85 before:via-black/62 before:via-62% before:to-transparent',
    light:
      'before:bg-linear-to-t before:from-white/94 before:via-white/74 before:via-62% before:to-transparent',
    none: '',
  },
  /** The words wait until the tile is pointed at; a touch screen always shows them. */
  onHover:
    '[@media(hover:hover)]:translate-y-2 [@media(hover:hover)]:opacity-0 transition-[opacity,translate] duration-240 group-hover/tile:translate-y-0 group-hover/tile:opacity-100 group-focus-within/tile:translate-y-0 group-focus-within/tile:opacity-100',
}
