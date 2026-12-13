/**
 * The theme editor's chrome scale, in one place so every panel reads as one
 * system (the calm, dense look of Framer, Linear and Shopify's editor):
 *
 * - type: 13px body, 12px labels, 11px meta; headings semibold with tight
 *   tracking; figures tabular; sentence case everywhere, never all caps
 * - rows: 32px tall on a 4px grid, 8px radius, a soft `muted/60` hover, and
 *   selected = a 10% accent wash plus a 2px accent bar on the left edge
 * - panels: 12px radius, hairline token borders
 * - motion: colour transitions at 150ms, off under reduced motion
 * - focus: a visible 2px ring in the accent on every interactive element
 *
 * Sizes are rem (0.25rem = 4px). Plain strings, no JSX, so this sits outside
 * the component-structure rule.
 */

/** Colour-only transition every hoverable row and button uses. */
export const CHROME_TRANSITION = 'transition-colors duration-150 motion-reduce:transition-none'

/** A visible keyboard focus ring, drawn inside so rows in a scroller aren't clipped. */
export const CHROME_FOCUS =
  'outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset'

/** 13px body text. */
export const CHROME_BODY = 'text-caption font-normal leading-5'

/** 12px label text. */
export const CHROME_LABEL = 'text-xs leading-4 font-medium'

/** 11px meta text: counts, hints, "by <app>". */
export const CHROME_META = 'text-micro leading-4 text-muted-foreground tabular-nums'

/** A group heading inside a panel: 11px medium muted, sentence case (never all caps). */
export const CHROME_GROUP_LABEL = 'text-micro leading-4 font-medium text-muted-foreground'

/** The 32px row every list in the sidebars uses. */
export const CHROME_ROW = 'relative flex h-8 items-center rounded-lg text-caption font-normal'

/**
 * One nesting level in Layers: a 0.75rem step (0.5rem margin, the 1px guide line, 0.1875rem
 * padding) for every list under a row, slot blocks and list items alike, so all rows of a depth
 * line up and deep trees keep their names readable.
 */
export const LAYER_NEST = 'ml-2 flex flex-col border-l border-border/80 pl-[0.1875rem]'

/** Row hover. */
export const CHROME_ROW_HOVER = 'hover:bg-muted/60 hover:text-foreground'

/**
 * Selected row: a 10% accent wash and a 2px accent bar at the left edge
 * (a pseudo-element, so it costs no layout). Pair with `relative`.
 */
export const CHROME_ROW_SELECTED =
  'bg-primary/10 text-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-primary'

/** A floating side panel on the editor backdrop. */
export const CHROME_PANEL = 'flex shrink-0 flex-col overflow-hidden bg-card'
