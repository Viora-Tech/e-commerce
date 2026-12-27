/**
 * What the Analytics pages read before they render: the same calls the Next server pages make
 * (apps/admin/src/app/(admin)/analytics/**), as React-free query options.
 */
import { ANSWER_REPORT_SLUG, parseSnapshot } from '@commerce/api/reports'
import { STARTER_QUERY } from '@commerce/core/analytics-query'
import type { SavedAnswer } from '@/components/analytics/answer-report-view'
import type { SavedQuery } from '@/components/analytics/query/query-report-view'
import { apiRange, parseRange, type RangeState, toHomeRange } from '@/lib/analytics-range'
import { api } from '@/lib/api-client'
import { istToday } from '@/lib/home-range'
import type { SearchParams } from '@/lib/list-query'
import { queryKeys } from './query-keys'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const QUERY_PARAM_MAX = 4000

/** `?saved=` when it is a report id, else null. */
export const savedId = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value : null

/** Analytics overview: its cards and the metrics chart for the range in the address. */
export function analyticsOverviewQuery(search: SearchParams) {
  const range = parseRange(search)
  return {
    queryKey: queryKeys.analytics.overview(range),
    queryFn: async () => {
      const { from, to } = toHomeRange(range)
      const [overview, metrics] = await Promise.all([
        api.analytics.overview({ range: apiRange(range) }),
        api.dashboard.analytics({ from, to, compare: range.compare ?? 'previous' }),
      ])
      return { range, overview, metrics }
    },
  }
}

/** Live view: who is on the store now, the globe and today's numbers. */
export function analyticsLiveQuery() {
  return {
    queryKey: queryKeys.analytics.live,
    queryFn: async () => {
      const day = istToday()
      const [live, globe, overview, metrics] = await Promise.all([
        api.analytics.live(undefined),
        api.dashboard.summary(undefined),
        api.analytics.overview({ range: { key: 'today' } }),
        api.dashboard.analytics({ from: day, to: day, compare: 'none' }),
      ])
      return { live, globe, today: { overview, metrics } }
    },
  }
}

/** Reports home: every report and the saved ones. */
export function reportsQuery() {
  return {
    queryKey: queryKeys.analytics.reports,
    queryFn: async () => {
      const [reports, saved] = await Promise.all([
        api.analytics.reports(undefined),
        api.analytics.savedReports(undefined),
      ])
      return { reports, saved }
    },
  }
}

/** One report's rows for the range in the address. */
export function reportQuery(slug: string, range: RangeState) {
  return {
    queryKey: queryKeys.analytics.report({ slug, range }),
    queryFn: () => api.analytics.report({ slug, range }),
  }
}

/** An AI answer's table as a report (#102): a saved snapshot, or null for the one just handed over. */
export function answerReportQuery(id: string | null) {
  return {
    queryKey: queryKeys.analytics.answer(id),
    queryFn: async (): Promise<SavedAnswer | null> => {
      const row = id ? await api.analytics.getSavedReport({ id }).catch(() => null) : null
      const snapshot = row?.reportSlug === ANSWER_REPORT_SLUG ? parseSnapshot(row.query) : null
      return row && snapshot ? { id: row.id, name: row.name, snapshot } : null
    },
  }
}

/** Custom query: the saved query (`?saved=`), an AI answer (`?q=`) or the starter, run once. */
export function queryReportQuery(input: { saved: string | null; q: string | undefined }) {
  return {
    queryKey: queryKeys.analytics.query(input),
    queryFn: async () => {
      const [row, ai] = await Promise.all([
        input.saved ? api.analytics.getSavedReport({ id: input.saved }).catch(() => null) : null,
        api.ai.status(undefined).catch(() => null),
      ])
      const saved: SavedQuery | null =
        row?.reportSlug === 'query' && row.query
          ? { id: row.id, name: row.name, source: row.query }
          : null
      /* `?q=`: an AI answer opened as a report (#102); the server parses and checks it like any query. */
      const q = input.q
      const asked = typeof q === 'string' && q.trim() && q.length <= QUERY_PARAM_MAX ? q : null
      const source = saved?.source ?? asked ?? STARTER_QUERY
      const out = await api.analytics.query({ source })
      return {
        key: saved?.id ?? asked ?? 'new',
        source,
        initial: out.ok ? { report: out.report, result: out.result, ms: out.ms } : null,
        saved,
        ai: !ai?.configured
          ? ('hidden' as const)
          : ai.assistant
            ? ('on' as const)
            : ('off' as const),
      }
    },
  }
}
