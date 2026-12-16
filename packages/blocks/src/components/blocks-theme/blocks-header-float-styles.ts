/**
 * Class strings of the Blocks header's floating look: a rounded glass bar with a gap above it
 * that narrows once the page scrolls, and its menus, search box and drawer as rounded cards.
 * Every piece inside the header answers to `data-float` on it (`in-data-float:`), so a header
 * without the look draws as before. `*-styles.ts` is scanned by Tailwind. Pure.
 */
/** A soft shadow under what floats; a light top edge shows on a dark one only. */
const SHADOW =
  '[--bk-float:0_1rem_2.5rem_-0.75rem_rgb(10_10_10/0.2)] in-data-[theme=dark]:[--bk-float:inset_0_0.0625rem_0_rgb(255_255_255/0.08),0_1rem_2.5rem_-0.5rem_rgb(0_0_0/0.7)]'
/** What opens from the bar: the scheme's surface, a shade lighter on a dark page. */
const RAISED =
  '[--bk-raised:var(--muted)] in-data-[theme=dark]:[--bk-raised:color-mix(in_srgb,var(--foreground)_3.5%,var(--muted))] [--bk-edge:color-mix(in_srgb,var(--foreground)_15%,transparent)]'
const GLASS =
  '[--bk-glass:color-mix(in_srgb,var(--muted)_86%,transparent)] in-data-[theme=dark]:[--bk-glass:color-mix(in_srgb,color-mix(in_srgb,var(--foreground)_3%,var(--background))_68%,transparent)]'

/**
 * The header itself: an empty strip the page shows through, and lets clicks through. Under the
 * admin's theme preview bar, which sticks to the top too, it sits below that.
 */
const STRIP =
  'pointer-events-none mt-6! bg-transparent! px-2 md:px-3 [&.sticky]:top-6! [body:has(>.sticky.top-0.z-50)_&.sticky]:top-15!'
/**
 * The bar in it. The glass is a layer of its own behind the bar's content; the bar's height never
 * changes, so narrowing moves nothing on the page.
 */
const BAR =
  "[&>div]:pointer-events-auto [&>div]:mx-auto! [&>div]:flex [&>div]:min-h-14 [&>div]:max-w-[min(100%,calc(var(--bk-wide,90rem)+1.5rem))] [&>div]:items-center [&>div]:px-2 md:[&>div]:min-h-15 md:[&>div]:px-5 lg:data-scrolled:[&>div]:max-w-[min(calc(100%-2rem),60rem)] [&>div]:before:absolute [&>div]:before:inset-0 [&>div]:before:-z-10 [&>div]:before:rounded-[calc(var(--radius)*1.5)] [&>div]:before:border [&>div]:before:border-solid [&>div]:before:border-[color-mix(in_srgb,var(--primary)_28%,transparent)] [&>div]:before:bg-(--bk-glass) [&>div]:before:shadow-(--bk-float) [&>div]:before:backdrop-blur-xl [&>div]:before:backdrop-saturate-150 [&>div]:before:content-[''] motion-safe:[&>div]:transition-[max-width] motion-safe:[&>div]:duration-[360ms] motion-safe:[&>div]:ease-[cubic-bezier(0.22,1,0.36,1)]"

export const HEADER_FLOAT = `${SHADOW} ${RAISED} ${GLASS} ${STRIP} ${BAR}`

const CARD =
  'in-data-float:border! in-data-float:border-solid! in-data-float:border-(--bk-edge)! in-data-float:bg-(--bk-raised)! in-data-float:shadow-(--bk-float)!'

/** What each piece adds to its own classes while the header floats. */
export const FLOAT = {
  button: 'in-data-float:size-10',
  link: 'in-data-float:min-h-[2.375rem] in-data-float:text-(--muted-foreground)! in-data-float:normal-case! in-data-float:font-medium! in-data-float:hover:text-(--primary)! in-data-float:aria-expanded:text-(--primary)!',
  panel: `in-data-float:top-[calc(100%+0.5rem)] in-data-float:rounded-[calc(var(--radius)*2)] ${CARD}`,
  panelClip: 'in-data-float:rounded-[inherit]',
  panelBox: 'in-data-float:max-w-none in-data-float:p-6',
  panelInner: 'in-data-float:py-0',
  row: 'in-data-float:rounded-[0.625rem] in-data-float:border-l-0 in-data-float:pr-3 in-data-float:text-[0.9375rem] in-data-float:hover:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)] in-data-float:hover:text-(--primary)! in-data-float:focus-visible:bg-[color-mix(in_srgb,var(--foreground)_5%,transparent)]',
  all: 'in-data-float:font-(family-name:--font-body) in-data-float:text-[0.9375rem] in-data-float:font-semibold',
  previewGrid: 'in-data-float:gap-3',
  /** Pictures are cut out on white: multiplied into a dark tile they would go black. */
  previewMedia: 'in-data-float:in-data-[theme=dark]:[&>img]:mix-blend-normal',
  dropdown: `in-data-float:rounded-[calc(var(--radius)*1.5)] ${CARD}`,
  search: CARD,
  /** A close button's own round ground. */
  close: 'in-data-float:bg-(--background)! in-data-float:hover:bg-(--foreground)!',
  heading: 'in-data-float:font-semibold in-data-float:normal-case',
  drawer: `in-data-float:inset-y-auto in-data-float:top-2 in-data-float:left-2 in-data-float:h-[calc(100dvh-5.5rem)] in-data-float:rounded-[calc(var(--radius)*2)] md:in-data-float:h-[calc(100dvh-1rem)] ${CARD}`,
  drawerHead: 'in-data-float:mb-4! in-data-float:[&>div]:flex',
  /** A whole row to tap, not only its words. */
  drawerSub: 'in-data-float:flex in-data-float:min-h-11 in-data-float:items-center',
}
