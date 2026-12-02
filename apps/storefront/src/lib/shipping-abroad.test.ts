/** WHAT: which courier options abroad show before "Show N more" (cheapest, fastest, next
 * cheapest) / WHY: owner, 2 Dec 2026: ShipGlobal quoted 7 services; show 3 like India. */
import { describe, expect, it } from 'vitest'
import { shownAbroad } from './shipping-abroad'

describe('shownAbroad', () => {
  it('shows every option when there are three or fewer', () => {
    expect([...shownAbroad([500, 300], -1)].sort()).toEqual([0, 1])
  })

  it('shows the cheapest, the fastest and the next cheapest', () => {
    // ShipGlobal to New York, 2 Dec: cheapest first, Express (index 5) arrives first.
    const prices = [1230, 1257, 1302, 1356, 1695, 1736, 2122]
    expect([...shownAbroad(prices, 5)].sort((a, b) => a - b)).toEqual([0, 1, 5])
  })

  it('fills with the cheapest when no option alone is fastest', () => {
    expect([...shownAbroad([900, 400, 700, 800], -1)].sort((a, b) => a - b)).toEqual([1, 2, 3])
  })
})
