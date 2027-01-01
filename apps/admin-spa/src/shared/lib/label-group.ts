/** SOURCE OF TRUTH: rows that share one label placement — WHAT: a context listing the labels of rows that belong together (Top/Bottom padding, a block's Background/Text colours, a scheme's colours) / WHY: each row alone decides whether its label fits beside the control, so a pair could split, one beside and one above; with a group, if one label goes above, all go above */
'use client'

import { createContext, useContext } from 'react'
import { labelFitsRow } from './customize-segments'

/** Provide with `<LabelGroup value={labels}>` around rows that belong together. */
export const LabelGroup = createContext<readonly string[] | null>(null)

/**
 * Whether this row's label sits beside its control: it fits, and so does every label of the
 * group it belongs to (if any).
 */
export function useLabelBeside(label: string): boolean {
  const group = useContext(LabelGroup)
  return labelFitsRow(label) && (group ?? []).every((l) => labelFitsRow(l))
}
