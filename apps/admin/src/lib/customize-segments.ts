/**
 * How the right panel draws a segmented choice, decided here for every one of them:
 *
 * - `icons`: alignment choices (left / centre / right, top / middle / bottom, stretch) become
 *   icon-only segments, as Shopify's, each named by its label (aria-label and tooltip);
 * - `row`: text segments that fit whole in the compact row's right column (label on the left);
 * - `stacked`: text segments that would be cut there go on their own full-width row under the
 *   label.
 *
 * The fit is measured from the option count and each label's rendered width at the segmented
 * control's 0.75rem medium type (`textWidthRem`; a character estimate outside a browser).
 */
import type { EditorGlyph } from '@commerce/ui/icons'
import { textWidthRem } from './measure-text'

export type SegmentLayout = 'icons' | 'row' | 'stacked'

/** An option value → its alignment glyph. */
const ALIGN_GLYPHS: Record<string, EditorGlyph> = {
  left: 'alignLeft',
  start: 'alignLeft',
  center: 'alignCenter',
  centre: 'alignCenter',
  right: 'alignRight',
  end: 'alignRight',
  stretch: 'alignStretch',
  justify: 'alignStretch',
  top: 'alignTop',
  middle: 'alignMiddle',
  bottom: 'alignBottom',
}

/** The compact row's control column (the right panel's 19.25rem less the label column and gap)
 * and its track's inset, in rem. */
const COLUMN_REM = 11.5
const TRACK_INSET_REM = 0.25
const GAP_REM = 0.125
/**
 * Room each segment keeps spare beyond its text and padding: the selected segment's ring and
 * shadow, a panel scrollbar and font rounding. A label must never be cut ("Medi…"), so a choice
 * that only just fits goes under its label instead.
 */
const SEGMENT_MARGIN_REM = 0.5
/** The segments' type. */
const SEGMENT_FONT = { sizeRem: 0.75, weight: 500 } as const

type SegmentOption = { label: string; value: unknown }

/** Each option's alignment glyph, or null when any option is not an alignment. */
export function alignGlyphs(options: readonly SegmentOption[]): EditorGlyph[] | null {
  if (options.length < 2) return null
  const glyphs = options.map((o) => (typeof o.value === 'string' ? ALIGN_GLYPHS[o.value] : null))
  return glyphs.every((g): g is EditorGlyph => Boolean(g)) ? glyphs : null
}

/** Whether every label fits whole in an equal share of the compact column. */
export function fitsCompactRow(options: readonly SegmentOption[]): boolean {
  const count = options.length
  if (count === 0) return true
  const share = (COLUMN_REM - TRACK_INSET_REM - GAP_REM * (count - 1)) / count
  const longest = Math.max(...options.map((o) => textWidthRem(o.label, SEGMENT_FONT)))
  return longest + segmentPaddingRem(count) + SEGMENT_MARGIN_REM <= share
}

/** The segments' side padding, both sides together: tighter as the choices grow. */
export function segmentPaddingRem(count: number): number {
  return count > 3 ? 0.5 : count === 3 ? 0.75 : 1.25
}

export function segmentLayout(options: readonly SegmentOption[]): SegmentLayout {
  if (alignGlyphs(options)) return 'icons'
  return fitsCompactRow(options) ? 'row' : 'stacked'
}

/** The compact row's label column, in rem (`FieldFrame`, `SettingRow`). */
export const LABEL_COLUMN_REM = 7
/** The labels' type. */
const LABEL_FONT = { sizeRem: 0.8125, weight: 400 } as const

/**
 * Whether a label fits on one line in the compact row's label column, measured as rendered.
 * One that does not goes above its control, never broken mid-word. (A label's dynamic-source
 * button sits at the row's far end in a compact row, so it takes no room here.)
 */
export function labelFitsRow(label: string): boolean {
  return textWidthRem(label, LABEL_FONT) <= LABEL_COLUMN_REM
}

/**
 * One rule for every segmented control: beside its label when the label fits the label column,
 * there are at most three choices and they fit whole (or are alignment icons); else the label
 * goes above and the choices take the full width.
 */
export function segmentsInline(label: string, options: readonly SegmentOption[]): boolean {
  return options.length <= 3 && labelFitsRow(label) && segmentLayout(options) !== 'stacked'
}
