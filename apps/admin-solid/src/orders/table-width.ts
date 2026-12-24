/**
 * The table's minimum width in rem, copied from apps/admin components/table/resource-table/
 * table-state.ts `tableMinWidth` (that file imports React, so it cannot be reused as is).
 * Percentage columns take their share first; the rest keep their minimum; past that the table
 * scrolls sideways. Never narrower than 8rem per column.
 */
const DEFAULT_MIN_REM = 8
const PERCENT = /(?:^|\s)w-\[(\d+(?:\.\d+)?)%\]/
const ARBITRARY_REM = /(?:^|\s)w-\[(\d+(?:\.\d+)?)rem\]/
const SPACING = /(?:^|\s)w-(\d+(?:\.\d+)?)(?:\s|$)/

export function tableMinWidth(columns: { class?: string | undefined; minWidth?: number | undefined }[]): number {
  let percent = 0
  let percentFloor = 0
  let fixed = 0
  let flexible = 0
  for (const column of columns) {
    const className = column.class ?? ''
    const share = PERCENT.exec(className)
    const min = column.minWidth ?? (share ? 0 : DEFAULT_MIN_REM)
    const rem = ARBITRARY_REM.exec(className)
    const spacing = SPACING.exec(className)
    if (share) {
      const part = Number(share[1]) / 100
      percent += part
      percentFloor = Math.max(percentFloor, min / part)
    } else if (rem) fixed += Number(rem[1])
    else if (spacing) fixed += Number(spacing[1]) / 4
    else flexible += min
  }
  const rest = Math.max(0.25, 1 - percent)
  const needed = Math.max(percentFloor, (fixed + flexible) / rest)
  return Math.ceil(Math.max(40, columns.length * DEFAULT_MIN_REM, needed))
}
