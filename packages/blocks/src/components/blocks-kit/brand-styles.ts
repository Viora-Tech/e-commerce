/** The Brand tile's classes and the Marquee's soft edges, whole so Tailwind finds them. */

export const BRAND_TILE = {
  root: 'group/brand flex w-[9.375rem] shrink-0 flex-col gap-3 text-inherit no-underline md:w-[12.5rem]',
  media:
    'block aspect-square overflow-hidden rounded-(--radius) border-[length:var(--border-width,0.0625rem)] border-(--border) bg-(--background) group-hover/brand:border-(--foreground) group-hover/brand:shadow-[0_0.875rem_1.875rem_-1.125rem_color-mix(in_srgb,var(--foreground)_30%,transparent)] group-focus-visible/brand:border-(--foreground) motion-safe:transition-[border-color,box-shadow,transform] motion-safe:duration-200 motion-safe:group-hover/brand:-translate-y-0.5 [&_img]:size-full [&_img]:object-cover [&_svg]:size-full',
  name: 'text-center font-(family-name:--font-heading) text-[0.8125rem] leading-normal font-bold tracking-[0.04em] uppercase underline-offset-[0.1875rem] group-hover/brand:underline',
}

const EDGE =
  "motion-reduce:before:hidden motion-reduce:after:hidden before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:z-[2] before:w-[14%] before:backdrop-blur-[0.3125rem] before:[mask-image:linear-gradient(90deg,#000,transparent)] before:content-[''] after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:z-[2] after:w-[14%] after:backdrop-blur-[0.3125rem] after:[mask-image:linear-gradient(-90deg,#000,transparent)] after:content-['']"

/** A moving row that fades and blurs into both sides; standing still, it wraps in the middle. */
export const SOFT_EDGES = {
  root: `relative motion-safe:[mask-image:linear-gradient(to_right,transparent,#000_8%,#000_92%,transparent)] ${EDGE}`,
  still:
    'motion-reduce:shrink motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:pr-0',
}

/** Only the last 2rem of each side fade, with no blur, moving or standing still. */
export const FADED_ENDS =
  '[mask-image:linear-gradient(90deg,transparent,#000_2rem,#000_calc(100%-2rem),transparent)]'
