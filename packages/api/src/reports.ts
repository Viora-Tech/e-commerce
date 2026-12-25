/**
 * Browser-safe report helpers (`@commerce/api/reports`): the report catalogue and the saved
 * "Ask AI" answer format, with no database or router behind them, so a page that runs in the
 * browser (the SPA admin) can use them without pulling in the whole API.
 */

export { ANSWER_REPORT_SLUG, type AnswerSnapshot, parseSnapshot } from './services/ai/answer-table'
export { findReport, type ReportDefinition } from './services/analytics-reports'
