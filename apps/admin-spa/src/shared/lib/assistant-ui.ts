/**
 * Pure helpers behind the Ask AI panel's Beautiful UI pieces (MIT, beautifului.dev): the
 * "Checked 3 things" step lines, the source chips that link to admin pages and the follow-up
 * questions under an answer. Every label comes from `data/assistant.ts`; nothing here reads
 * the model's words.
 */

import { routes } from './routes'

/** One line of the "Checked N things" trace. */
export type ThinkingStep = { id: string; label: string; status: 'running' | 'done' | 'failed' }

/** The admin page that shows what a read tool looked at, for its source chip. */
const TOOL_PAGES: Record<string, { page: string; href: string }> = {
  salesSummary: { page: 'analytics', href: routes.analytics.home() },
  orderRates: { page: 'analytics', href: routes.analytics.home() },
  topProducts: { page: 'reports', href: routes.analytics.reports() },
  analyticsQuery: { page: 'reports', href: routes.analytics.reports() },
  pendingOrders: { page: 'orders', href: routes.orders.list() },
  orderDetails: { page: 'orders', href: routes.orders.list() },
  abandonedCheckouts: { page: 'abandoned', href: routes.orders.abandonedCheckouts() },
  lowStock: { page: 'stock', href: routes.stock.inventory() },
  stockSummary: { page: 'stock', href: routes.stock.inventory() },
  slowMovers: { page: 'stock', href: routes.stock.inventory() },
  findProducts: { page: 'products', href: routes.products.list() },
  productDetails: { page: 'products', href: routes.products.list() },
  listCollections: { page: 'collections', href: routes.products.collections() },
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

/** Most chips for store text under one answer: the best hits, not every one the search read. */
const SEARCH_CHIPS = 3

/**
 * Chips for the store text the answer drew on (`storeSearch`): the best hits of the turn,
 * one per admin page, the title as the label (a Knowledge base answer says so; a past chat
 * never shows the shopper's words).
 */
export function searchLinks(
  sources: { sources?: { kind: string; title: string; href: string }[] }[],
  labels: { knowledge: (title: string) => string; reply: string },
  max = SEARCH_CHIPS,
): { href: string; label: string }[] {
  const seen = new Set<string>()
  const out: { href: string; label: string }[] = []
  for (const s of sources.flatMap((x) => x.sources ?? [])) {
    if (seen.has(s.href)) continue
    seen.add(s.href)
    const label =
      s.kind === 'knowledge'
        ? labels.knowledge(s.title)
        : s.kind === 'reply'
          ? labels.reply
          : s.title
    out.push({ href: s.href, label })
    if (out.length >= max) break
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
