import type { AnswerTable } from '@commerce/api'
import { describe, expect, it } from 'vitest'
import { assistantContent } from '@/data/assistant'
import {
  followUpsFor,
  insightOf,
  sourceLinks,
  statusFilters,
  stepLabel,
  thinkingSteps,
} from './assistant-ui'

const copy = assistantContent

function table(partial: Partial<AnswerTable>): AnswerTable {
  return { columns: [], rows: [], chart: null, query: null, range: null, ...partial }
}

describe('step labels', () => {
  it('reads every read tool in plain words', () => {
    for (const tool of [
      'salesSummary',
      'topProducts',
      'lowStock',
      'stockSummary',
      'slowMovers',
      'orderRates',
      'pendingOrders',
      'abandonedCheckouts',
      'orderDetails',
      'findProducts',
      'productDetails',
      'listCollections',
      'analyticsQuery',
    ]) {
      expect(copy.thinking.steps[tool], tool).toBeTruthy()
    }
  })

  it('falls back for a tool it does not know', () => {
    expect(stepLabel('somethingNew', copy.thinking.steps, 'Checked your store')).toBe(
      'Checked your store',
    )
  })

  it('keeps the order and status of each call', () => {
    const steps = thinkingSteps(
      [
        { id: 'a', tool: 'salesSummary', status: 'done' },
        { id: 'b', tool: 'lowStock', status: 'running' },
      ],
      copy.thinking.steps,
      copy.thinking.fallback,
    )
    expect(steps).toEqual([
      { id: 'a', label: 'Read sales numbers', status: 'done' },
      { id: 'b', label: 'Checked stock levels', status: 'running' },
    ])
  })
})

describe('sourceLinks', () => {
  it('gives one chip per page, first use first', () => {
    expect(sourceLinks(['pendingOrders', 'orderDetails', 'salesSummary'], copy.links)).toEqual([
      { href: '/orders', label: 'Orders' },
      { href: '/analytics', label: 'Analytics' },
    ])
  })

  it('skips tools with no page', () => {
    expect(sourceLinks(['sectionSettings'], copy.links)).toEqual([])
  })
})

describe('followUpsFor', () => {
  it('takes questions for the tools used, at most three, no repeats', () => {
    const out = followUpsFor(['lowStock', 'slowMovers'], copy.followUps.byTool, [])
    expect(out).toEqual([
      'Which products sell slowly?',
      'Top products this month?',
      'Which products are running out?',
    ])
  })

  it('leaves out what was already asked, ignoring case', () => {
    const out = followUpsFor(['pendingOrders'], copy.followUps.byTool, ['which orders are LATE?'])
    expect(out).toEqual(['Abandoned checkouts this week?'])
  })

  it('offers nothing when no tool ran', () => {
    expect(followUpsFor([], copy.followUps.byTool, [])).toEqual([])
  })
})

describe('statusFilters', () => {
  const orders = table({
    columns: [
      { id: 'number', kind: 'text' },
      { id: 'status', kind: 'label' },
    ],
    rows: [
      { key: '1', values: { number: '#1', status: 'paid' } },
      { key: '2', values: { number: '#2', status: 'pending' } },
      { key: '3', values: { number: '#3', status: 'paid' } },
    ],
  })

  it('counts each status value', () => {
    expect(statusFilters(orders)).toEqual({
      column: 'status',
      kind: 'label',
      options: [
        { value: 'paid', count: 2 },
        { value: 'pending', count: 1 },
      ],
    })
  })

  it('needs a status column with two or more values', () => {
    expect(statusFilters(table({ columns: [{ id: 'title', kind: 'text' }] }))).toBeNull()
    expect(
      statusFilters(
        table({
          columns: [{ id: 'paymentStatus', kind: 'label' }],
          rows: [{ key: '1', values: { paymentStatus: 'paid' } }],
        }),
      ),
    ).toBeNull()
  })
})

describe('insightOf', () => {
  it('adds up money over days', () => {
    const t = table({
      columns: [
        { id: 'day', kind: 'date' },
        { id: 'net_sales', kind: 'money' },
      ],
      rows: [
        { key: 'a', values: { day: '2026-12-01', net_sales: 1000 } },
        { key: 'b', values: { day: '2026-12-02', net_sales: 2500 } },
      ],
      chart: { kind: 'line', x: 'day', y: 'net_sales' },
    })
    expect(insightOf(t)).toEqual({ kind: 'total', value: 3500, yKind: 'money' })
  })

  it('shows the latest value for a rate', () => {
    const t = table({
      columns: [
        { id: 'day', kind: 'date' },
        { id: 'rate', kind: 'percent' },
      ],
      rows: [
        { key: 'a', values: { day: '2026-12-01', rate: 0.1 } },
        { key: 'b', values: { day: '2026-12-02', rate: 0.2 } },
      ],
      chart: { kind: 'line', x: 'day', y: 'rate' },
    })
    expect(insightOf(t)).toEqual({ kind: 'latest', value: 0.2, yKind: 'percent' })
  })

  it('names the leading bar by category', () => {
    const t = table({
      columns: [
        { id: 'title', kind: 'text' },
        { id: 'units', kind: 'count' },
      ],
      rows: [
        { key: 'a', values: { title: 'Mouse', units: 4 } },
        { key: 'b', values: { title: 'Pad', units: 9 } },
      ],
      chart: { kind: 'bar', x: 'title', y: 'units' },
    })
    expect(insightOf(t)).toEqual({
      kind: 'top',
      name: 'Pad',
      xKind: 'text',
      value: 9,
      yKind: 'count',
    })
  })

  it('has nothing to say without a chart', () => {
    expect(insightOf(table({}))).toBeNull()
  })
})
