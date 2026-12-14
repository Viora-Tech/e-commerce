/**
 * How the right panel draws a segmented choice, decided here for every one of them:
 *
 * - `icons`: alignment choices (left / centre / right, top / middle / bottom, stretch) become
 *   icon-only segments, as Shopify's, each named by its label (aria-label and tooltip);
 * - `row`: text segments that fit whole in the compact row's right column (label on the left);
 * - `stacked`: text segments that would be cut there go on their own full-width row under the
 *   label.
 *
 * The fit is measured from the option count and the longest label, at the segmented control's
 * 0.75rem type. Pure.
 */
import type { EditorGlyph } from '@commerce/ui/icons'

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

/** The compact row's control column (3/5 of the panel) and its track's inset, in rem. */
const COLUMN_REM = 11
const TRACK_INSET_REM = 0.25
const GAP_REM = 0.125
/** One character of the segments' 0.75rem medium type, a little generous. */
const CHAR_REM = 0.45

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
  // The segments' side padding: 0.625rem each side, 0.25rem past three options.
  const padding = count > 3 ? 0.5 : 1.25
  const longest = Math.max(...options.map((o) => o.label.length))
  return longest * CHAR_REM + padding <= share
}

export function segmentLayout(options: readonly SegmentOption[]): SegmentLayout {
  if (alignGlyphs(options)) return 'icons'
  return fitsCompactRow(options) ? 'row' : 'stacked'
}

/** The compact row's label column, in rem (`FieldFrame`, `SettingRow`). */
export const LABEL_COLUMN_REM = 7
/** One character of the labels' 0.8125rem regular type, a little generous. */
const LABEL_CHAR_REM = 0.45
/** Room the label's dynamic-source button takes beside it, in rem. */
const LABEL_ACTION_REM = 1.5

/**
 * Whether a label fits on one line in the compact row's label column (beside its dynamic-source
 * button when it has one). One that does not goes above its control, never broken mid-word.
 */
export function labelFitsRow(label: string, withAction = false): boolean {
  return label.length * LABEL_CHAR_REM <= LABEL_COLUMN_REM - (withAction ? LABEL_ACTION_REM : 0)
}

/**
 * One rule for every segmented control: beside its label when the label fits the label column,
 * there are at most three choices and they fit whole (or are alignment icons); else the label
 * goes above and the choices take the full width.
 */
export function segmentsInline(label: string, options: readonly SegmentOption[]): boolean {
  return options.length <= 3 && labelFitsRow(label) && segmentLayout(options) !== 'stacked'
}
