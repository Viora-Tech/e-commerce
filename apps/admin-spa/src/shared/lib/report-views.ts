/**
 * When this browser last opened each report, for the Reports list's "Last viewed" column
 * (Shopify's default sort). Per viewer and per browser, like Shopify's own list; nothing is
 * stored on the server. Keys: `report:<slug>`, `saved:<id>`.
 */
const KEY = 'koo_report_views'

export type ReportViews = Record<string, string>

export function readReportViews(): ReportViews {
  try {
    const raw = window.localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? (parsed as ReportViews) : {}
  } catch {
    return {}
  }
}

/** Notes that a report was opened now. Blocked storage simply forgets it. */
export function markReportViewed(key: string, now = new Date()): void {
  try {
    const views = readReportViews()
    views[key] = now.toISOString()
    window.localStorage.setItem(KEY, JSON.stringify(views))
  } catch {
    /* Private window or blocked storage. */
  }
}
