/**
 * The theme editor's chrome scale, in one place so every panel reads as one
 * system (the calm, dense look of Framer, Linear and Shopify's editor):
 *
 * - type: 13px body, 12px labels, 11px meta; headings semibold with tight
 *   tracking; figures tabular; sentence case everywhere, never all caps
 * - rows: 32px tall on a 4px grid, 8px radius, a soft `muted/60` hover, and
 *   selected = filled in the text colour (Shopify's filled row), never the merchant's accent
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

/**
 * Where a dragged Layers row will land (frame 30): its slot drawn as a 2px line in the text
 * colour (near-black, light in dark mode; never blue) with a hollow dot at its start, in place
 * of the kit's dashed tile. For a `SortableList`'s `itemClassName`.
 */
export const LAYER_DROP_LINE =
  'data-dragging:bg-transparent! data-dragging:outline-0! data-dragging:*:opacity-0! data-dragging:before:absolute data-dragging:before:inset-x-1 data-dragging:before:top-1/2 data-dragging:before:h-0.5 data-dragging:before:-translate-y-1/2 data-dragging:before:rounded-full data-dragging:before:bg-foreground data-dragging:after:absolute data-dragging:after:top-1/2 data-dragging:after:left-0 data-dragging:after:size-2 data-dragging:after:-translate-y-1/2 data-dragging:after:rounded-full data-dragging:after:border-2 data-dragging:after:border-foreground data-dragging:after:bg-card'

/** 11px meta text: counts, hints, "by <app>". */
export const CHROME_META = 'text-micro leading-4 text-muted-foreground tabular-nums'

/** A group heading inside a panel: 11px medium muted, sentence case (never all caps). */
export const CHROME_GROUP_LABEL = 'text-micro leading-4 font-medium text-muted-foreground'

/** The 32px row every list in the sidebars uses. */
export const CHROME_ROW = 'relative flex h-8 items-center rounded-lg text-caption font-normal'

/**
 * One nesting level in Layers: a plain 0.75rem step (no guide line, as in Shopify) for every list
 * under a row, slot blocks and list items alike, so all rows of a depth line up and deep trees
 * keep their names readable. The 0.125rem above and between rows keeps a filled row from
 * touching its neighbours (its section's row included).
 */
export const LAYER_NEST = 'ml-3 flex flex-col gap-0.5 pt-0.5'

/**
 * "⊕ Add block", the first row of every container in Layers (Shopify): its ⊕ where the
 * children's pictures sit (3.375rem: drag handle, chevron and gaps of a child row), muted and
 * regular weight so a deep tree stays quiet, foreground on hover (Shopify; never blue).
 * Greyed (`aria-disabled`) at the deepest nesting level.
 */
export const LAYER_ADD_ROW =
  'flex h-8 w-full items-center gap-2 rounded-lg pl-[3.375rem] text-left text-caption font-normal text-muted-foreground transition-colors duration-150 hover:bg-muted/60 hover:text-foreground data-[popup-open]:bg-muted/60 data-[popup-open]:text-foreground motion-reduce:transition-none aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground/60 aria-disabled:hover:bg-transparent'

/** Row hover. */
export const CHROME_ROW_HOVER = 'hover:bg-muted/60 hover:text-foreground'

/**
 * Selected row: filled in the text colour with the page colour on it (Shopify's filled row:
 * near-black in light mode, near-white in dark). Not `primary`: that follows the accent the
 * merchant picked for the admin, so a green accent painted the rows green.
 */
export const CHROME_ROW_SELECTED = 'bg-foreground text-background'

/** Muted text and icons on a selected row. */
export const CHROME_ROW_SELECTED_MUTED = 'text-background/70'

/** The eye, ⋯ and chevron buttons on a selected row. */
export const CHROME_ROW_SELECTED_BUTTON =
  'text-background/70 hover:bg-background/15 hover:text-background'

/** The fade behind the buttons at a selected row's end, in the row's own fill. */
export const CHROME_ROW_SELECTED_FADE = 'from-foreground via-foreground'

/** A floating side panel on the editor backdrop. */
export const CHROME_PANEL = 'flex shrink-0 flex-col overflow-hidden bg-card'
