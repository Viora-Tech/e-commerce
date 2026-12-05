/**
 * Pure helpers behind the Ask AI panel's Beautiful UI pieces (MIT, beautifului.dev): the
 * "Checked 3 things" step lines, the source chips that link to admin pages, the follow-up
 * questions under an answer, the status chips over a table and the insight card's headline.
 * Every label comes from `data/assistant.ts`; nothing here reads the model's words.
 */
import type { AnswerTable, ReportColumnKind } from '@commerce/api'

type CellValue = AnswerTable['rows'][number]['values'][string]

/** One line of the "Checked N things" trace. */
export type ThinkingStep = { id: string; label: string; status: 'running' | 'done' | 'failed' }

/** The admin page that shows what a read tool looked at, for its source chip. */
const TOOL_PAGES: Record<string, { page: string; href: string }> = {
  salesSummary: { page: 'analytics', href: '/analytics' },
  orderRates: { page: 'analytics', href: '/analytics' },
  topProducts: { page: 'reports', href: '/analytics/reports' },
  analyticsQuery: { page: 'reports', href: '/analytics/reports' },
  pendingOrders: { page: 'orders', href: '/orders' },
  orderDetails: { page: 'orders', href: '/orders' },
  abandonedCheckouts: { page: 'abandoned', href: '/orders/abandoned-checkouts' },
  lowStock: { page: 'stock', href: '/stock/inventory' },
  stockSummary: { page: 'stock', href: '/stock/inventory' },
  slowMovers: { page: 'stock', href: '/stock/inventory' },
  findProducts: { page: 'products', href: '/products' },
  productDetails: { page: 'products', href: '/products' },
  listCollections: { page: 'collections', href: '/products/collections' },
}

/** A step's plain words ("Read sales numbers"); an unknown tool gets the fallback. */
export function stepLabel(tool: string, steps: Record<string, string>, fallback: string): string {
  return steps[tool] ?? fallback
}

/** The trace lines for a turn's tool calls, in the order they ran. */
export function thinkingSteps(
  sources: { id: string; tool: string; status: ThinkingStep['status'] }[],
  steps: Record<string, string>,
  fallback: string,
): ThinkingStep[] {
  return sources.map((s) => ({
    id: s.id,
    label: stepLabel(s.tool, steps, fallback),
    status: s.status,
  }))
}

/** One chip per admin page the answer's numbers came from, first use first. */
export function sourceLinks(
  tools: string[],
  pages: Record<string, string>,
): { href: string; label: string }[] {
  const seen = new Set<string>()
  const out: { href: string; label: string }[] = []
  for (const tool of tools) {
    const target = TOOL_PAGES[tool]
    const label = target ? pages[target.page] : undefined
    if (!target || !label || seen.has(target.href)) continue
    seen.add(target.href)
    out.push({ href: target.href, label })
  }
  return out
}

/**
 * Up to `max` follow-up questions for the tools an answer used, without repeats and without
 * anything the merchant already asked in this conversation.
 */
export function followUpsFor(
  tools: string[],
  byTool: Record<string, readonly string[]>,
  asked: string[],
  max = 3,
): string[] {
  const done = new Set(asked.map((q) => q.trim().toLowerCase()))
  const out: string[] = []
  for (const tool of new Set(tools)) {
    for (const question of byTool[tool] ?? []) {
      const key = question.trim().toLowerCase()
      if (done.has(key)) continue
      done.add(key)
      out.push(question)
      if (out.length >= max) return out
    }
  }
  return out
}

/** A table's status column (`status`, `paymentStatus`…) and how many rows hold each value. */
export function statusFilters(
  table: AnswerTable,
): { column: string; kind: ReportColumnKind; options: { value: string; count: number }[] } | null {
  const column = table.columns.find(
    (c) => /status$/i.test(c.id) && (c.kind === 'label' || c.kind === 'text'),
  )
  if (!column) return null
  const counts = new Map<string, number>()
  for (const row of table.rows) {
    const value = row.values[column.id]
    if (typeof value !== 'string' || !value) continue
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  // One value for every row filters nothing.
  if (counts.size < 2) return null
  return {
    column: column.id,
    kind: column.kind,
    options: [...counts].map(([value, count]) => ({ value, count })),
  }
}

/** Kinds where adding the rows up gives a real total (sales, orders), not a rate. */
const SUMMABLE: ReadonlySet<ReportColumnKind> = new Set(['money', 'count'])

export type Insight =
  | { kind: 'total'; value: number; yKind: ReportColumnKind }
  | { kind: 'latest'; value: number; yKind: ReportColumnKind }
  | {
      kind: 'top'
      name: CellValue
      xKind: ReportColumnKind
      value: number
      yKind: ReportColumnKind
    }

/**
 * The insight card's headline number: the total over time for sales and counts, the latest
 * value for rates, or the leading bar for a chart by category. Null when there is no chart.
 */
export function insightOf(table: AnswerTable): Insight | null {
  const chart = table.chart
  if (!chart || !table.rows.length) return null
  const yKind = table.columns.find((c) => c.id === chart.y)?.kind ?? 'count'
  const xKind = table.columns.find((c) => c.id === chart.x)?.kind ?? 'text'
  const values = table.rows.map((r) => r.values[chart.y])
  const numbers = values.map((v) => (typeof v === 'number' ? v : 0))
  if (chart.kind === 'bar' && xKind !== 'date' && xKind !== 'month') {
    let best = 0
    numbers.forEach((n, i) => {
      if (n > (numbers[best] ?? 0)) best = i
    })
    const row = table.rows[best]
    if (!row) return null
    return {
      kind: 'top',
      name: row.values[chart.x] ?? null,
      xKind,
      value: numbers[best] ?? 0,
      yKind,
    }
  }
  if (SUMMABLE.has(yKind)) {
    return { kind: 'total', value: numbers.reduce((a, b) => a + b, 0), yKind }
  }
  return { kind: 'latest', value: numbers.at(-1) ?? 0, yKind }
}
