import { describe, expect, it } from 'vitest'
import { snapmintBadge } from './snapmint-badge'

describe('Snapmint badge at checkout', () => {
  it('says No-cost only while the shop adds no Snapmint fee', () => {
    expect(snapmintBadge(undefined)).toBe('No-cost EMI on UPI')
    expect(snapmintBadge({ value: 0 })).toBe('No-cost EMI on UPI')
    expect(snapmintBadge({ value: -200 })).toBe('No-cost EMI on UPI')
    expect(snapmintBadge({ value: 500 })).toBe('EMI on UPI')
  })
})
