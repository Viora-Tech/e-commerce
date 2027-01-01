import type { AnalyticsTargetView } from '@commerce/api'
import type { TargetMetric } from '@commerce/core/home-metrics'

/** What the Create target page edits: the amount as typed, the month as `YYYY-MM`. */
export type TargetDraft = {
  metric: TargetMetric | null
  amount: string
  month: string
  name: string
  /** The name was typed: it stops following the month ("Dec target"). */
  named: boolean
  onDashboard: boolean
}

/** What opens the editor: a new target (maybe prefilled by a suggestion) or a saved one. */
export type TargetEditorSeed =
  | {
      kind: 'new'
      metric?: TargetMetric | undefined
      targetValue?: number | undefined
      month?: string | undefined
    }
  | { kind: 'edit'; target: AnalyticsTargetView }
