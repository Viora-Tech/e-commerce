/**
 * On a page shorter than the screen something has to push the footer to the bottom. Usually the
 * main area does, painted with the colour scheme. A Blocks theme paints its sections with its own
 * page colour instead, so that room showed as a near-black (or white) strip over the footer. Here
 * it takes the page colour, but only under a Blocks section: an older section's dark or light
 * words are made for the scheme, and its page keeps it.
 */
export default function PageSpareRoom() {
  return (
    <div
      aria-hidden="true"
      className="hidden grow bg-(--background) [main:has(>div:last-of-type>[data-bk-root])+&]:block"
    />
  )
}

/** The main area beside it: it grows unless the spare room does. */
export const MAIN_WITH_SPARE_ROOM = 'grow has-[>div:last-of-type>[data-bk-root]]:grow-0'
