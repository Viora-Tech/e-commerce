/**
 * Class strings of the kit's content page blocks (blog, article, photo grid, timeline, 404), kept
 * whole here so Tailwind finds them. `!` where an imported theme's page sizes or colours the same
 * tag outside Tailwind's layers.
 */
const LINE = 'border-[length:var(--border-width,0.0625rem)] border-solid border-(--border)'
const RING =
  'outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)'
const CARD = `${LINE} rounded-[calc(var(--radius)*1.5)] bg-(--muted)`

/** A page's own words: no wider than is easy to read. A wide table scrolls inside itself. */
export const PAGE_TEXT =
  'rte w-full max-w-[45rem] text-base leading-[1.7] text-(--foreground)! font-(family-name:--font-body) wrap-anywhere [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto'

export const BLOG = {
  tags: 'm-0! flex list-none flex-wrap gap-2 p-0',
  tag: `inline-flex min-h-[2.125rem] items-center rounded-(--radius) px-3 py-1.5 text-sm leading-5 no-underline motion-safe:transition-colors ${LINE} ${RING}`,
  tagOff: 'text-(--muted-foreground)! hover:border-(--foreground) hover:text-(--foreground)!',
  tagOn: 'border-(--foreground)! bg-(--foreground) text-(--background)!',
  grid: 'grid grid-cols-1 gap-2 md:grid-cols-2 md:gap-4 min-[61.875rem]:grid-cols-3 min-[75rem]:grid-cols-4',
  card: `group/post flex h-full flex-col overflow-hidden text-(--foreground)! no-underline! motion-safe:transition-colors hover:border-[color-mix(in_srgb,var(--foreground)_35%,transparent)] ${CARD} ${RING}`,
  media:
    'block aspect-[16/10] overflow-hidden bg-[color-mix(in_srgb,var(--foreground)_5%,var(--muted))] bg-[radial-gradient(90%_70%_at_50%_18%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)]',
  image:
    'size-full! object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover/post:scale-[1.03]',
  words: 'flex flex-col gap-2 px-4 pt-[1.625rem] pb-[1.125rem]',
  meta: 'm-0! text-xs text-(--muted-foreground)',
  title:
    'm-0! text-lg! leading-[1.3]! font-bold! tracking-[-0.02em]! normal-case! text-(--foreground) wrap-anywhere',
  excerpt: 'm-0! line-clamp-3 text-sm leading-normal text-(--muted-foreground)',
  empty: 'm-0! text-base text-(--muted-foreground)',
}

export const POST_PAGE = {
  back: `inline-flex w-fit items-center gap-2 rounded-sm text-sm text-(--muted-foreground)! no-underline hover:text-(--foreground)! [&_svg]:rotate-180 ${RING}`,
  tags: 'm-0! flex flex-wrap items-center gap-2 text-sm text-(--muted-foreground)',
  tag: `inline-flex items-center rounded-full px-3 py-1 leading-5 text-(--foreground)! no-underline hover:border-(--foreground) ${LINE} ${RING}`,
  near: 'grid w-full gap-4 sm:grid-cols-2',
  nearLink: `flex min-w-0 flex-col gap-1 rounded-sm text-sm leading-5 text-(--foreground)! no-underline hover:underline ${RING}`,
  nearLabel: 'text-xs leading-[1.125rem] text-(--muted-foreground)',
}

export const SERIES = {
  list: 'm-0! grid w-full list-none gap-3 p-0',
  item: `${CARD} relative grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 px-4 py-3 motion-safe:transition-colors hover:border-[color-mix(in_srgb,var(--foreground)_35%,transparent)]`,
  plain: `${CARD} relative px-4 py-3`,
  current: 'bg-[color-mix(in_srgb,var(--primary)_12%,transparent)]!',
  number: 'font-bold text-(--primary)',
  title: 'font-semibold text-(--foreground)! no-underline wrap-anywhere outline-none',
  /** The link covers its whole card, and the card wears its focus ring. */
  cover:
    "after:absolute after:inset-0 after:rounded-[calc(var(--radius)*1.5)] after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-(--ring)",
  excerpt: 'm-0! text-sm text-(--muted-foreground)',
  nav: 'flex w-full flex-col gap-4 md:flex-row md:justify-between',
  step: 'h-auto! min-h-12 max-w-full min-w-0! shrink! wrap-anywhere py-2.5! text-center whitespace-normal! max-md:w-full',
  stepBack: '[&_svg]:rotate-180',
  /** With no note before it, the next one stays on its own side. */
  stepNext: 'md:ms-auto!',
}

export const PHOTOS = {
  /** A large one and two beside it; on a phone the first is as wide as the two under it. */
  feature:
    'grid w-full auto-rows-[8.5rem] grid-cols-2 grid-rows-[13rem] gap-2 md:auto-rows-[clamp(10rem,18vw,19rem)] md:grid-cols-3 md:grid-rows-none md:gap-3 [&>li:first-child]:col-span-2 md:[&>li:first-child]:row-span-2',
  even: 'grid w-full grid-cols-2 gap-2 md:grid-cols-3 md:gap-3 [&>li]:aspect-[4/3]',
  item: 'min-w-0',
  tile: `group/photo block size-full cursor-zoom-in overflow-hidden rounded-[calc(var(--radius)*2)]! border-[length:var(--border-width,0.0625rem)]! border-solid! border-(--border)! bg-(--muted)! p-0! ${RING}`,
  image:
    'size-full! object-cover motion-safe:transition-transform motion-safe:duration-500 motion-safe:group-hover/photo:scale-[1.03]',
  dialog:
    'm-auto! h-dvh max-h-none w-dvw max-w-none flex-col border-0 bg-black/90 p-0 text-white backdrop:bg-black/60 open:flex',
  stage: 'flex min-h-0 flex-1 items-center justify-center px-4 md:px-20',
  shown: 'h-auto! max-h-full! w-auto! max-w-full! object-contain',
  button:
    'inline-flex size-11 items-center justify-center rounded-full! border-0! bg-white/15! text-white! outline-none hover:bg-white/25! focus-visible:ring-2 focus-visible:ring-white',
  top: 'flex items-center justify-between gap-4 p-4',
  count: 'm-0! text-sm',
  nav: 'flex items-center justify-center gap-4 p-4',
  previous: 'rotate-180',
}

export const PHOTO_WORD = {
  root: 'flex w-full items-start justify-center gap-[clamp(0.75rem,3vw,2.5rem)]',
  letter: 'grid w-[clamp(5rem,26vw,20rem)] grid-cols-5 gap-[clamp(0.125rem,0.3vw,0.25rem)]',
  tile: `block aspect-square overflow-hidden rounded-[clamp(0.25rem,0.6vw,0.625rem)] bg-(--muted) outline-none hover:z-[1] hover:border-(--primary) focus-visible:ring-2 focus-visible:ring-(--ring) motion-safe:transition-transform motion-safe:duration-200 motion-safe:hover:scale-110 ${LINE}`,
  image: 'size-full! object-cover',
  plain:
    'm-0! text-center text-[clamp(6rem,24vw,16rem)] leading-none font-bold tracking-[-0.04em] text-(--foreground)',
}

const CHIP =
  'inline-flex h-[1.375rem] w-fit items-center gap-1 rounded-full px-2 text-[0.6875rem] leading-none font-semibold tracking-[0.04em] uppercase'
export const TIMELINE = {
  chip: {
    done: `${CHIP} bg-[color-mix(in_srgb,var(--color-success,#1f9254)_12%,transparent)] text-(--color-success,#1f9254)`,
    now: `${CHIP} bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] text-(--primary)`,
    planned: `${CHIP} border border-dashed border-[color-mix(in_srgb,var(--muted-foreground)_55%,transparent)] text-(--muted-foreground)`,
  },
  dot: 'size-1.5 rounded-full bg-current motion-safe:animate-pulse',
  text: 'max-w-full wrap-anywhere text-base leading-[1.7] text-(--muted-foreground) [&_a]:text-(--primary)! [&_p]:m-0! [&_p+p]:mt-4!',
  picture: 'mt-4! h-auto! w-full! rounded-(--radius)',
  link: `mt-4! inline-flex w-fit items-center gap-2 border-0 border-b border-solid border-(--foreground) pb-0.5 text-sm text-(--foreground)! no-underline hover:border-(--primary) hover:text-(--primary)! ${RING}`,
  note: 'm-0! mt-10! w-full max-w-[57.5rem] border-0 border-t-[length:var(--border-width,0.0625rem)] border-solid border-(--border) pt-4 text-xs leading-normal text-(--muted-foreground)',
  quiet: 'text-(--muted-foreground)!',
  /** Cards side by side, each led by its time in large figures. */
  cards: {
    list: 'm-0! grid w-full list-none grid-cols-1 gap-3 p-0 min-[61.875rem]:grid-cols-3',
    item: `flex min-w-0 flex-col items-start gap-3 rounded-[calc(var(--radius)*2)] bg-(--muted) bg-[radial-gradient(60%_120%_at_100%_0%,color-mix(in_srgb,var(--primary)_15%,transparent),transparent_70%)] p-[clamp(1.25rem,2.2vw,2rem)] ${LINE}`,
    when: 'm-0! max-w-full wrap-anywhere text-[clamp(2.5rem,1.6rem+2.6vw,4.5rem)] leading-none font-bold tracking-[-0.04em] text-(--primary)',
    title:
      'm-0! mb-2! max-w-full wrap-anywhere text-[1.375rem]! leading-[1.2]! font-bold! tracking-[-0.02em]! normal-case!',
  },
  /** One line down the page: the time on the left, a mark on the line, the card on the right. */
  line: {
    list: 'm-0! flex w-full max-w-[57.5rem] list-none flex-col p-0',
    item: 'group/entry relative grid grid-cols-[2.25rem_minmax(0,1fr)] pb-10 last:pb-0 md:grid-cols-[12.5rem_3rem_minmax(0,1fr)] md:pb-12',
    again: '-mt-6!',
    when: 'col-start-2 m-0! wrap-anywhere mb-3! text-[1.375rem] leading-none font-bold tracking-[0.02em] uppercase md:sticky md:top-24 md:col-start-1 md:row-start-1 md:mb-0! md:self-start md:text-end md:text-[1.625rem]',
    mark: 'col-start-1 row-start-1 mt-0.5! inline-flex size-[1.125rem] items-center justify-center justify-self-center rounded-full border-2 border-solid md:col-start-2 md:mt-[0.1875rem]! md:size-[1.375rem]',
    markOf: {
      done: 'border-(--color-success,#1f9254) bg-(--color-success,#1f9254) text-(--background)',
      now: 'border-(--primary) bg-(--background) text-(--primary) shadow-[0_0_0_0.25rem_color-mix(in_srgb,var(--primary)_16%,transparent)]',
      planned: 'border-dashed border-(--border) bg-(--background)',
    },
    thread: {
      base: 'absolute top-[1.625rem] bottom-1.5 left-[1.0625rem] border-0 border-l-2 group-last/entry:hidden md:top-[1.9375rem] md:left-[13.9375rem]',
      done: 'border-solid border-[color-mix(in_srgb,var(--color-success,#1f9254)_55%,var(--border))]',
      now: 'border-solid border-(--border)',
      planned: 'border-dashed border-(--border)',
    },
    card: `col-start-2 flex min-w-0 flex-col items-start rounded-(--radius) bg-(--background) p-6 hover:border-[color-mix(in_srgb,var(--foreground)_22%,var(--border))] md:col-start-3 md:row-start-1 min-[61.875rem]:p-8 motion-safe:transition-[translate,border-color] motion-safe:hover:-translate-y-0.5 ${LINE}`,
    cardNow:
      'border-[color-mix(in_srgb,var(--primary)_28%,var(--border))]! bg-[color-mix(in_srgb,var(--primary)_3%,var(--background))]!',
    title:
      'm-0! mb-2! max-w-full wrap-anywhere text-xl! leading-[1.2]! font-semibold! tracking-[-0.015em]! normal-case!',
    meta: 'mb-3! flex',
  },
}
