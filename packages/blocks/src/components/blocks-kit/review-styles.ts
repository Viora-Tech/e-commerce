/**
 * The Blocks kit's reviews at the theme's full size (score, reviewers, photo browser, moving wall):
 * the classes, kept here so Tailwind finds them and the components stay short.
 */

/** Review stars are gold on every theme, as shoppers know them. */
const GOLD = 'text-[#f5b301]'

export const SCORE = {
  box: 'flex flex-col items-center gap-2 text-center',
  line: 'flex items-baseline gap-2 font-(family-name:--font-heading) leading-none font-bold',
  number:
    'bg-[linear-gradient(135deg,var(--foreground)_30%,var(--primary))] bg-clip-text text-[clamp(4rem,10vw,7.5rem)] tracking-[-0.03em] text-transparent tabular-nums',
  outOf: 'text-[clamp(1.375rem,3vw,2.125rem)] text-(--muted-foreground)',
  stars: 'relative inline-block text-[1.625rem] leading-none tracking-[0.25rem]',
  starsBase: 'text-(--border)',
  starsFill: `absolute inset-y-0 left-0 overflow-hidden whitespace-nowrap ${GOLD}`,
  /** Drawn in parts: the number alone in the text colour, extra large, or the rest of it. */
  part: 'flex flex-col items-start gap-2 text-left',
  giant:
    'text-[clamp(5rem,3rem+8vw,11rem)] tracking-[-0.05em] text-(--foreground) tabular-nums leading-none',
  partCount: 'm-0! text-[0.9375rem] text-(--muted-foreground)',
  count: 'mt-2! mb-0! text-[0.9375rem] text-(--muted-foreground)',
}

export const REVIEWERS = {
  /** Clipped sideways on phones: a hidden name tag near the edge would make the page wider. */
  row: 'flex justify-center max-md:overflow-x-clip',
  left: 'flex justify-start max-md:overflow-x-clip',
  item: 'group/who relative -ml-2! grid size-10 cursor-default place-items-center rounded-full! border-2! border-solid! border-(--background)! p-0! text-sm! font-bold! first:ml-0! hover:z-2 focus-visible:z-2 motion-safe:transition-transform motion-safe:hover:-translate-y-1 motion-safe:hover:scale-[1.08]',
  person: 'text-white!',
  more: 'bg-[color-mix(in_srgb,var(--foreground)_18%,var(--background))] text-xs! text-(--foreground)',
  tip: 'pointer-events-none absolute bottom-[calc(100%+0.625rem)] left-1/2 z-3 -translate-x-1/2 translate-y-1.5 rounded-lg bg-(--foreground) px-2.5 py-1.5 text-center text-xs leading-[1.3] font-medium whitespace-nowrap text-(--background) opacity-0 group-hover/who:translate-y-0 group-hover/who:opacity-100 group-focus-visible/who:translate-y-0 group-focus-visible/who:opacity-100 motion-safe:transition-[opacity,translate]',
  tipName: 'block text-[0.8125rem] font-bold',
}

export const BROWSER = {
  raised: 'rounded-[calc(var(--radius)*2)]! bg-(--muted)!',
  box: 'w-full overflow-hidden rounded-[0.875rem] border border-solid border-(--border) bg-(--background) shadow-[0_1.875rem_3.75rem_-2.1875rem_rgb(0_0_0/55%)]',
  bar: 'grid h-11 grid-cols-[auto_1fr_auto] items-center gap-4 border-b border-solid border-(--border) bg-[color-mix(in_srgb,var(--foreground)_4%,var(--background))] px-4',
  dot: 'size-[0.6875rem] rounded-full bg-[color-mix(in_srgb,var(--foreground)_16%,transparent)]',
  address:
    'inline-flex h-7 w-[min(100%,20rem)] items-center justify-center gap-1.5 justify-self-center rounded-lg bg-[color-mix(in_srgb,var(--foreground)_7%,transparent)] text-xs text-(--muted-foreground)',
  count: 'min-w-11 text-right text-xs text-(--muted-foreground) tabular-nums',
  screen: 'relative aspect-[4/3] cursor-pointer overflow-hidden bg-(--muted)',
  slide:
    'invisible absolute inset-0 m-0! opacity-0 motion-safe:transition-[opacity,visibility] motion-safe:duration-[800ms] data-active:visible data-active:opacity-100',
  image:
    'size-full! object-cover motion-safe:group-data-active/slide:animate-[kit-settle_6s_ease-out_both]',
  caption:
    'absolute inset-x-0 bottom-0 flex flex-wrap items-center gap-x-3 gap-y-1 bg-linear-to-b from-transparent to-black/72 px-6 pt-12 pb-4 text-sm text-white',
  stars: `tracking-[0.125rem] ${GOLD}`,
  name: 'font-bold',
  product: 'basis-full text-[0.8125rem] text-white/80! underline underline-offset-[0.1875rem]',
  progress:
    'relative -mt-[0.1875rem]! h-[0.1875rem] bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]',
  fill: 'block size-full origin-left scale-x-0 bg-(--primary) motion-safe:animate-[kit-fill_var(--photo-time,4.5s)_linear_both]',
}

const MOVE = 'motion-safe:animate-[marquee_var(--wall-time)_linear_infinite] [--gap:0rem]'
const RISE = 'motion-safe:animate-[marquee-vertical_var(--wall-time)_linear_infinite] [--gap:0rem]'

/** The wall: four tilted columns on a computer, two flat rows edge to edge on a phone. */
export const WALL = {
  rows: 'grid gap-4 [mask-image:linear-gradient(90deg,transparent,#000_6%,#000_94%,transparent)] max-md:mx-[calc(50%_-_50vw)]! max-md:w-screen md:hidden',
  row: 'group/row flex overflow-hidden motion-reduce:overflow-x-auto',
  rowCards: `flex shrink-0 items-stretch gap-4 pr-4 group-focus-within/row:[animation-play-state:paused] group-hover/row:[animation-play-state:paused] ${MOVE}`,
  rowCard: 'w-[min(78vw,20rem)]',
  stage:
    'group/wall flex h-[35rem] items-center justify-center overflow-hidden [mask-composite:intersect] [mask-image:linear-gradient(to_bottom,transparent,#000_18%,#000_82%,transparent),linear-gradient(to_right,transparent,#000_14%,#000_86%,transparent)] [perspective:56.25rem] max-md:hidden',
  plane:
    'flex gap-4 [transform-style:preserve-3d] [transform:translateX(-2.5rem)_translateZ(-5rem)_rotateX(18deg)_rotateY(-10deg)_rotateZ(16deg)]',
  column: 'h-[55rem] overflow-hidden',
  columnCards: `flex flex-col gap-4 pb-4 group-hover/wall:[animation-play-state:paused] ${RISE}`,
  still: '[animation-play-state:paused]!',
  back: '[animation-direction:reverse]',
}

/** One card: `big` in the rows, `small` in the columns. */
export const WALL_CARD = {
  root: 'flex flex-col overflow-hidden rounded-(--radius) border border-solid border-(--border) bg-(--background) text-(--foreground) transition-[border-color,transform] duration-300 hover:border-(--foreground) motion-safe:hover:-translate-y-0.5',
  raised:
    '[&]:rounded-[calc(var(--radius)*1.5)] [&]:bg-(--muted) shadow-[inset_0_0.0625rem_0_rgb(255_255_255/0.05),0_0.0625rem_0.125rem_rgb(10_10_10/0.04),0_0.75rem_2rem_-0.75rem_rgb(10_10_10/0.12)]',
  big: 'h-full gap-3 p-6',
  small: 'w-[14.375rem] gap-2 p-4',
  photo: 'max-w-none! border-b border-solid border-(--border) object-cover',
  photoBig: '-mx-6! -mt-6! mb-0! h-40! w-[calc(100%+3rem)]!',
  photoSmall: '-mx-4! -mt-4! mb-0! h-[6.875rem]! w-[calc(100%+2rem)]!',
  stars: 'flex h-4 items-center gap-1 text-sm font-medium',
  title: 'm-0! font-(family-name:--font-heading) text-base! leading-tight! font-medium! uppercase',
  body: 'm-0! leading-[1.6] text-(--muted-foreground)',
  bodyBig: 'line-clamp-5 text-sm',
  bodySmall: 'line-clamp-4 text-[0.8125rem]',
  foot: 'mt-auto! flex items-center gap-3 border-t border-solid border-(--border) pt-3',
  avatar:
    'grid size-8 flex-none place-items-center rounded-full bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)] text-[0.8125rem] font-bold uppercase',
  who: 'grid min-w-0 gap-px',
  name: 'truncate text-sm leading-normal font-semibold',
  verified:
    'inline-flex items-center gap-1 text-xs leading-normal text-(--muted-foreground) [&_svg]:text-(--primary)',
  product:
    'block truncate text-[0.78125rem] leading-7 text-(--muted-foreground)! no-underline hover:text-(--foreground)! hover:underline',
}

export const WRITE = {
  dialog:
    'fixed inset-0 m-auto! h-fit max-h-[min(40rem,calc(100svh-3rem))] w-[min(35rem,calc(100vw-2rem))] rounded-[calc(var(--radius)*1.5)] border border-solid border-(--border) bg-(--background) p-0! text-(--foreground) shadow-[0_1.875rem_5rem_-1.875rem_rgb(0_0_0/60%)] backdrop:bg-[rgb(10_10_12/55%)] backdrop:backdrop-blur-xs',
  panel: 'relative grid gap-3 p-8',
  close:
    'absolute top-3 right-3 grid size-9 cursor-pointer place-items-center rounded-full border-0! bg-transparent! text-inherit! hover:bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]!',
  eyebrow: 'm-0! text-xs font-bold tracking-[0.12em] text-(--primary) uppercase',
  title: 'mt-0! mb-2! font-(family-name:--font-heading) text-2xl! leading-tight!',
  field:
    'flex items-center gap-2 rounded-full border border-solid border-(--border) px-4 text-(--muted-foreground) focus-within:border-(--primary)',
  input:
    'h-12! min-w-0 flex-1 border-0! bg-transparent! p-0! text-base! text-(--foreground)! shadow-none! outline-none!',
  results: 'm-0! grid max-h-80 list-none gap-1 overflow-y-auto p-0!',
  result:
    'flex items-center gap-3 rounded-(--radius) p-2 text-(--foreground)! no-underline hover:bg-[color-mix(in_srgb,var(--primary)_10%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--primary)_10%,transparent)]',
  thumb: 'size-12 flex-none rounded object-cover',
  cta: 'ml-auto text-[0.8125rem] font-semibold whitespace-nowrap text-(--primary)',
  note: 'm-0! text-sm text-(--muted-foreground)',
}
