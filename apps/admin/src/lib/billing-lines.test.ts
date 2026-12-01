import { describe, expect, it } from 'vitest'
import { billLines, feeBillDate, linesInTab, usageBillId } from './billing-lines'

const planBill = {
  id: 'p1',
  plan: 'growth' as const,
  interval: 'month' as const,
  number: 1001,
  amountPaise: 117_882,
  periodStart: new Date('2026-11-05T00:00:00Z'),
  periodEnd: new Date('2026-12-05T00:00:00Z'),
  status: 'paid' as const,
  paidAt: new Date('2026-11-05T00:00:00Z'),
  url: 'https://sales.example/orders/1001',
}

const feeBill = {
  id: 'u1',
  month: '2026-10',
  ordersCounted: 240,
  feeOrders: 40,
  totalPaise: 4_720,
  status: 'due' as const,
  paidAt: null,
  url: null,
}

const appBill = {
  id: 'a1',
  pluginId: 'emi',
  number: 990,
  amountPaise: 58_882,
  periodStart: new Date('2026-09-20T00:00:00Z'),
  periodEnd: new Date('2026-10-20T00:00:00Z'),
  status: 'active' as const,
  paidAt: new Date('2026-09-20T00:00:00Z'),
  url: null,
}

describe('billLines', () => {
  it('lists plan, fee and app bills together, newest first', () => {
    const lines = billLines({ plan: [planBill], fees: [feeBill], apps: [appBill] })
    expect(lines.map((l) => l.kind)).toEqual(['plan', 'fees', 'app'])
    expect(lines[1]?.issuedAt.toISOString()).toBe('2026-11-01T00:00:00.000Z')
  })

  it('reads a paid app month as paid and a fee month as having no bill number', () => {
    const lines = billLines({ plan: [], fees: [feeBill], apps: [appBill] })
    expect(lines.find((l) => l.kind === 'app')?.status).toBe('paid')
    expect(lines.find((l) => l.kind === 'fees')?.number).toBeNull()
  })

  it('filters by status tab', () => {
    const lines = billLines({ plan: [planBill], fees: [feeBill], apps: [appBill] })
    expect(linesInTab(lines, 'all')).toHaveLength(3)
    expect(linesInTab(lines, 'paid').map((l) => l.kind)).toEqual(['plan', 'app'])
    expect(linesInTab(lines, 'due').map((l) => l.kind)).toEqual(['fees'])
    expect(linesInTab(lines, 'cancelled')).toEqual([])
  })

  it('gives a fee line its usage bill id for the CSV and nothing for the others', () => {
    const lines = billLines({ plan: [planBill], fees: [feeBill], apps: [] })
    expect(lines.map(usageBillId)).toEqual([null, 'u1'])
  })
})

describe('feeBillDate', () => {
  it('rolls December over to the next January', () => {
    expect(feeBillDate('2026-12').toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })
})
