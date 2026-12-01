import {
  monthPeriod,
  type TargetMetric,
  type TargetPeriod,
  targetDaysLeft,
  targetProgress,
  targetStatus,
} from '@commerce/core/home-metrics'
import type { StoreTx } from '@commerce/db'
import { analyticsTarget } from '@commerce/db'
import { ORPCError } from '@orpc/server'
import { asc, desc, eq } from 'drizzle-orm'
import type { VisitorSource } from '../context'
import { DAY_MS, istDayStart, istIsoDate } from './analytics-buckets'
import { homeAnalytics } from './home-analytics.service'

/** What the dashboard's figures need beyond the transaction: the store and its visitor counts. */
export type TargetReadOptions = {
  storeId: string
  visitors?: VisitorSource | undefined
  /** Today as an IST day; tests pin it. */
  today?: string | undefined
}

export type TargetInput = {
  name: string
  metric: TargetMetric
  targetValue: number
  period: TargetPeriod
  onDashboard: boolean
}

type TargetRow = typeof analyticsTarget.$inferSelect

/** One saved target with where it stands today. */
export type AnalyticsTargetView = {
  id: string
  name: string
  metric: TargetMetric
  targetValue: number
  period: TargetPeriod
  onDashboard: boolean
  /** The metric over the period so far, from the dashboard's own figures. */
  current: number
  progress: number | null
  status: ReturnType<typeof targetStatus>
  daysLeft: number
  createdAt: Date
}

/** A target Suggested targets offers for this month, from the store's past numbers. */
export type TargetSuggestion = {
  metric: TargetMetric
  targetValue: number
  period: TargetPeriod
  /** How it was worked out, for the line under it. */
  basis: 'lastMonthPlus10' | 'threeMonthAverage' | 'lastMonth'
  /** The past figure it starts from. */
  base: number
}

const todayIst = () => istIsoDate(new Date())

const dayBefore = (iso: string) => istIsoDate(new Date(istDayStart(iso).getTime() - DAY_MS))

/**
 * Each metric's value over `from`..`to` through `homeAnalytics`, the dashboard's own reader:
 * cancelled and test orders left out, sessions from real shoppers only. A span that has not
 * started is all zeros without a read.
 */
async function metricsOver(
  tx: StoreTx,
  span: { from: string; to: string },
  opts: TargetReadOptions,
): Promise<Record<TargetMetric, number> | null> {
  if (span.from > span.to) return null
  const read = await homeAnalytics(tx, {
    from: span.from,
    to: span.to,
    compare: 'none',
    storeId: opts.storeId,
    visitors: opts.visitors,
  })
  return Object.fromEntries(Object.entries(read.metrics).map(([m, f]) => [m, f.value])) as Record<
    TargetMetric,
    number
  >
}

function view(row: TargetRow, current: number, today: string): AnalyticsTargetView {
  const metric = row.metric as TargetMetric
  const targetValue = Number(row.targetValue)
  const period = { start: row.periodStart, end: row.periodEnd }
  return {
    id: row.id,
    name: row.name,
    metric,
    targetValue,
    period,
    onDashboard: row.onDashboard,
    current,
    progress: targetProgress(current, targetValue),
    status: targetStatus({ metric, value: current, target: targetValue, period, today }),
    daysLeft: targetDaysLeft(period, today),
    createdAt: row.createdAt,
  }
}

/**
 * The store's targets with their progress, newest period first. Targets sharing a period share
 * one read of the figures; a period's read stops at today.
 */
export async function listTargets(
  tx: StoreTx,
  opts: TargetReadOptions,
): Promise<AnalyticsTargetView[]> {
  const today = opts.today ?? todayIst()
  const rows = await tx
    .select()
    .from(analyticsTarget)
    .orderBy(desc(analyticsTarget.periodStart), asc(analyticsTarget.createdAt))
  const spans = new Map<string, { from: string; to: string }>()
  for (const r of rows) {
    const to = r.periodEnd < today ? r.periodEnd : today
    spans.set(`${r.periodStart}|${to}`, { from: r.periodStart, to })
  }
  const reads = new Map(
    await Promise.all(
      [...spans].map(async ([key, span]) => [key, await metricsOver(tx, span, opts)] as const),
    ),
  )
  return rows.map((r) => {
    const to = r.periodEnd < today ? r.periodEnd : today
    const figures = reads.get(`${r.periodStart}|${to}`)
    return view(r, figures?.[r.metric as TargetMetric] ?? 0, today)
  })
}

function checked(input: TargetInput) {
  if (input.period.start > input.period.end) {
    throw new ORPCError('BAD_REQUEST', { message: 'The time period ends before it starts.' })
  }
  return {
    name: input.name.trim(),
    metric: input.metric,
    targetValue: String(input.targetValue),
    periodStart: input.period.start,
    periodEnd: input.period.end,
    onDashboard: input.onDashboard,
  }
}

async function one(tx: StoreTx, id: string, opts: TargetReadOptions) {
  const list = await listTargets(tx, opts)
  const found = list.find((t) => t.id === id)
  if (!found) throw new ORPCError('NOT_FOUND')
  return found
}

export async function createTarget(
  tx: StoreTx,
  input: TargetInput,
  createdBy: string | null,
  opts: TargetReadOptions,
) {
  const [row] = await tx
    .insert(analyticsTarget)
    .values({ ...checked(input), storeId: opts.storeId, createdBy })
    .returning({ id: analyticsTarget.id })
  return one(tx, row?.id as string, opts)
}

export async function updateTarget(
  tx: StoreTx,
  id: string,
  input: TargetInput,
  opts: TargetReadOptions,
) {
  const [row] = await tx
    .update(analyticsTarget)
    .set({ ...checked(input), updatedAt: new Date() })
    .where(eq(analyticsTarget.id, id))
    .returning({ id: analyticsTarget.id })
  if (!row) throw new ORPCError('NOT_FOUND')
  return one(tx, row.id, opts)
}

/** "Remove from dashboard" keeps the target; only its card goes. */
export async function setTargetOnDashboard(tx: StoreTx, id: string, onDashboard: boolean) {
  const [row] = await tx
    .update(analyticsTarget)
    .set({ onDashboard, updatedAt: new Date() })
    .where(eq(analyticsTarget.id, id))
    .returning({ id: analyticsTarget.id })
  if (!row) throw new ORPCError('NOT_FOUND')
  return { id: row.id, onDashboard }
}

export async function deleteTarget(tx: StoreTx, id: string) {
  const [row] = await tx
    .delete(analyticsTarget)
    .where(eq(analyticsTarget.id, id))
    .returning({ id: analyticsTarget.id })
  if (!row) throw new ORPCError('NOT_FOUND')
  return { id: row.id }
}

/** Whole rupees, rounded up to the next ₹100 so a suggestion reads as a round goal. */
const roundMoneyUp = (paise: number) => Math.ceil(paise / 10_000) * 10_000

/**
 * Suggested targets for this month, from the store's own past (Shopify's "Suggested targets"):
 * gross sales and orders 10% over last month, AOV at the last three months' average, conversion
 * rate at last month's. A metric with nothing to start from is left out.
 */
export async function suggestTargets(
  tx: StoreTx,
  opts: TargetReadOptions,
): Promise<TargetSuggestion[]> {
  const today = opts.today ?? todayIst()
  const period = monthPeriod(today)
  const lastMonth = monthPeriod(dayBefore(period.start))
  const threeBack = monthPeriod(dayBefore(monthPeriod(dayBefore(lastMonth.start)).start))
  const [last, three] = await Promise.all([
    metricsOver(tx, { from: lastMonth.start, to: lastMonth.end }, opts),
    metricsOver(tx, { from: threeBack.start, to: lastMonth.end }, opts),
  ])
  const out: TargetSuggestion[] = []
  const add = (s: Omit<TargetSuggestion, 'period'>) => {
    if (s.base > 0 && s.targetValue > 0) out.push({ ...s, period })
  }
  const gross = last?.gross ?? 0
  add({
    metric: 'gross',
    base: gross,
    targetValue: roundMoneyUp(gross * 1.1),
    basis: 'lastMonthPlus10',
  })
  const orders = last?.orders ?? 0
  add({
    metric: 'orders',
    base: orders,
    targetValue: Math.ceil(orders * 1.1),
    basis: 'lastMonthPlus10',
  })
  const aov = three?.aov ?? 0
  add({ metric: 'aov', base: aov, targetValue: roundMoneyUp(aov), basis: 'threeMonthAverage' })
  const conversion = last?.conversion ?? 0
  add({ metric: 'conversion', base: conversion, targetValue: conversion, basis: 'lastMonth' })
  return out
}
