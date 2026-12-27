/** Class strings the Year recap slides share (Figma "Year recap 2026", "7 · Redesign samples"). */

/** A hero number or word: Archivo Black Italic, tight; white from the page unless a colour is added. */
export const RECAP_BIG = 'font-recap-display font-black italic leading-[0.88] tracking-[-0.03em]'
/** A slide's headline (58 on a phone in the frames, bigger on a computer). */
export const RECAP_HEADING =
  'font-recap-display text-[2.75rem] font-black italic leading-[0.92] tracking-[-0.03em] text-recap-text text-balance wrap-break-word lg:text-[4.5rem]'
/** The spaced caps label over a slide ("MOST-USED GEAR"). */
export const RECAP_EYEBROW =
  'font-recap-label text-[0.8125rem] font-bold uppercase tracking-[0.12em] text-recap-lilac'
/** Small spaced caps under a number. */
export const RECAP_LABEL =
  'font-recap-label text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-recap-muted'
/** The body line under the facts. */
export const RECAP_MUTED = 'font-recap-body text-[0.9375rem] leading-snug text-recap-muted'
/** A white tag with dark caps (the brand over a product). */
export const RECAP_TAG =
  'inline-flex w-fit items-center rounded-[0.25rem] bg-white px-3 py-1 font-recap-label text-[0.75rem] font-bold uppercase tracking-[0.1em] text-recap-ink'
/** A dark tag beside the white one. */
export const RECAP_TAG_DARK =
  'inline-flex w-fit items-center rounded-[0.25rem] bg-recap-key px-3 py-1 font-recap-label text-[0.75rem] font-bold uppercase tracking-[0.1em] text-recap-text'

/*
 * Slanted buttons: the logo's cut drawn by a skewed layer behind the label, so the label stays
 * upright and the focus ring is not clipped.
 */
const SLANT =
  'relative isolate inline-flex items-center justify-center gap-3 whitespace-nowrap font-recap-label text-[0.875rem] font-bold uppercase tracking-[0.1em] no-underline touch-manipulation transition-[scale] duration-[140ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] motion-reduce:active:scale-100 before:absolute before:inset-0 before:-z-10 before:-skew-x-[20deg] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-recap-cyan disabled:opacity-60'
/** White slanted button with dark words (Start, Shop now). */
export const RECAP_SLANT_LIGHT = `${SLANT} min-h-11 px-7 text-recap-ink before:bg-white`
/** Dark slanted button (Share beside Shop now). */
export const RECAP_SLANT_DARK = `${SLANT} min-h-11 px-7 text-recap-text before:bg-recap-key`
/** The small slanted ← → keys of the computer layout. */
export const RECAP_SLANT_KEY_LIGHT = `${SLANT} h-9 w-11 text-recap-ink before:bg-white`
export const RECAP_SLANT_KEY_DARK = `${SLANT} h-9 w-11 text-recap-text before:bg-recap-key`
/** A product name or a big word as the slide's title (58 on a phone in the frames). */
export const RECAP_TITLE =
  'font-recap-display text-[3.625rem] font-black italic leading-[0.88] tracking-[-0.03em] text-recap-text text-balance wrap-break-word lg:text-[5.5rem]'
