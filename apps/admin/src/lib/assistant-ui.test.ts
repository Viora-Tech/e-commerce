import { describe, expect, it } from 'vitest'
import { assistantContent } from '@/data/assistant'
import { followUpsFor, sourceLinks, stepLabel, thinkingSteps } from './assistant-ui'

const copy = assistantContent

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
