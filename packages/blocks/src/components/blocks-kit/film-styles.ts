/**
 * Classes for a carousel of films: slides with a moving picture edge to edge, the arrows, progress
 * bars and Scroll button over it. Kept whole here so Tailwind finds them. Pure.
 */
import { BK } from '../blocks-theme/blocks-theme-styles'

export const FILM = {
  /** The slide: as tall as its carousel, dark until the picture is there. */
  slide:
    'group/film relative isolate flex min-h-[28rem] w-full flex-col overflow-hidden bg-[var(--color-dark-band,#1f1f21)]',
  media: 'absolute inset-0 -z-10 overflow-hidden',
  /** Follows the pointer a little (`--film-x`, `--film-y` from the carousel, -1 to 1). */
  drift:
    'absolute inset-0 scale-[1.04] transform-[translate3d(calc(var(--film-x,0)*-0.5rem),calc(var(--film-y,0)*-0.5rem),0)] transition-transform duration-450 ease-(--ease-out) motion-reduce:scale-100 motion-reduce:transform-none',
  fill: 'absolute inset-0 size-full object-cover',
  scrim: {
    left: 'absolute inset-0 bg-[linear-gradient(100deg,rgb(0_0_0/var(--film-shade)),rgb(0_0_0/calc(var(--film-shade)*0.45))_42%,transparent_74%)] after:absolute after:inset-0 after:bg-[radial-gradient(130%_100%_at_0%_100%,var(--primary),transparent_62%)] after:opacity-10 after:content-[""]',
    center:
      'absolute inset-0 bg-[linear-gradient(to_top,rgb(0_0_0/var(--film-shade)),rgb(0_0_0/calc(var(--film-shade)*0.5))_34%,transparent_66%)] after:absolute after:inset-0 after:bg-[radial-gradient(120%_90%_at_50%_100%,var(--primary),transparent_62%)] after:opacity-10 after:content-[""]',
    right:
      'absolute inset-0 bg-[linear-gradient(260deg,rgb(0_0_0/var(--film-shade)),rgb(0_0_0/calc(var(--film-shade)*0.45))_42%,transparent_74%)] after:absolute after:inset-0 after:bg-[radial-gradient(130%_100%_at_100%_100%,var(--primary),transparent_62%)] after:opacity-10 after:content-[""]',
  },
  grain: 'pointer-events-none absolute inset-0 bg-size-[8.75rem_8.75rem] opacity-6',
  /** The slide's blocks, rising in when it comes on. `data-off` is set by the carousel. */
  content:
    'flex w-full flex-1 flex-col justify-center gap-3 px-24! py-8! max-md:px-18! [&>*]:transition-[opacity,translate] [&>*]:duration-600 [&>*]:ease-out [[data-off]>&>*]:translate-y-3.5 [[data-off]>&>*]:opacity-0! motion-reduce:[&>*]:transition-none',
  align: {
    left: 'items-start md:max-w-[35rem]',
    center: 'mx-auto! items-center text-center md:max-w-[40rem]',
    right: 'ms-auto! items-end text-right md:max-w-[35rem]',
  },
  /** The last block leaves the column for the bottom of the picture, clear of the bars. */
  pinLast:
    '[&>:last-child]:absolute! [&>:last-child]:bottom-16 [&>:last-child]:left-24 [&>:last-child]:w-max [&>:last-child]:max-w-[28.75rem] max-md:[&>:last-child]:inset-x-5 max-md:[&>:last-child]:bottom-18 max-md:[&>:last-child]:w-auto max-md:[&>:last-child]:max-w-none',
}

/** The carousel's own parts over the film. */
export const FILM_CONTROLS = {
  arrow: `absolute! top-1/2 z-[2] flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full! border-0! bg-white/90! p-0! text-[#1f1f21]! transition-colors hover:bg-[#1f1f21]! hover:text-white! md:size-11 ${BK.focus}`,
  bars: 'absolute left-1/2 z-[2] flex -translate-x-1/2 gap-2 rounded-full bg-black/25 px-3 py-2',
  bar: `relative block h-1 w-7 cursor-pointer overflow-hidden rounded-full! border-0! p-0! ${BK.focus}`,
  barOn: 'bg-white/45!',
  barOff: 'bg-white/30!',
  barFill: 'absolute inset-0 block origin-left scale-x-0 rounded-full bg-white',
  cue: `absolute! bottom-4 left-1/2 z-[2] flex -translate-x-1/2 cursor-pointer items-center gap-2 rounded-full! border-0! bg-black/25! px-3! py-2! text-xs! leading-normal! tracking-[0.08em]! text-white! uppercase transition-colors hover:bg-white! hover:text-[#1f1f21]! ${BK.focus}`,
  cueArrow: 'inline-flex animate-bounce motion-reduce:animate-none',
}

/** Fine film grain: one small tile of noise, drawn by the browser. */
export const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23g)'/%3E%3C/svg%3E\")"
