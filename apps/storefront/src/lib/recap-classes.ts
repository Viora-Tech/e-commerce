/** Class strings the Year recap slides share (Figma "Year recap 2026", "8 · Calm data style"). */

/** A slide's one big sentence: Geist SemiBold 44 on a phone, tight. */
export const RECAP_HEADING =
  'font-recap-body text-[2.75rem] font-semibold leading-[1.05] tracking-[-0.03em] text-recap-text text-balance wrap-break-word lg:text-[4rem]'
/** The words under the headline. */
export const RECAP_BODY =
  'font-recap-body text-[1rem] leading-[1.45] text-recap-body lg:text-[1.125rem]'
/** Small grey words (labels under numbers, notes). */
export const RECAP_MUTED = 'font-recap-body text-[0.75rem] leading-snug text-recap-muted'
/** The small violet line over a headline ("Your most-loved gear"). */
export const RECAP_EYEBROW = 'font-recap-body text-[0.8125rem] font-medium text-recap-lilac'
/** A number in a stats row. */
export const RECAP_STAT =
  'font-recap-body text-[1.75rem] font-semibold leading-tight text-recap-text'

export const RECAP_PILL_BASE =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-recap-body font-medium no-underline touch-manipulation transition-[scale,background-color] duration-[140ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:active:scale-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-recap-lilac disabled:opacity-40'
/** White pill (Next, Start, Shop now). */
export const RECAP_PILL_LIGHT = `${RECAP_PILL_BASE} min-h-11 px-5 text-[0.875rem] bg-white text-recap-ink`
/** Dark pill (Share my year, Instagram, WhatsApp). */
export const RECAP_PILL_DARK = `${RECAP_PILL_BASE} min-h-11 px-5 text-[0.875rem] bg-recap-panel text-recap-text`
/** The footer's small white Next pill (2.25rem tall, its tap area padded by the footer). */
export const RECAP_PILL_NEXT = `${RECAP_PILL_BASE} relative h-9 px-4 after:absolute after:inset-x-0 after:-inset-y-1 text-[0.8125rem] bg-white text-recap-ink`
