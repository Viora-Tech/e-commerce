import { describe, expect, it } from 'vitest'
import { offAppsNamed } from './off-couriers'

const delhivery = { id: 'delhivery', label: 'Delhivery', carrier: 'delhivery' }
const rapidshyp = { id: 'rapidshyp', label: 'RapidShyp', carrier: null }
const route = (carrier: string, channel = 'any') => ({ carrier, channel, speed: 'any' as const })

describe('offAppsNamed', () => {
  it('names the courier a rule uses by itself or by its app', () => {
    const off = [delhivery, rapidshyp]
    expect(offAppsNamed([route('delhivery')], off)).toEqual([delhivery])
    expect(offAppsNamed([route('bluedart', 'rapidshyp')], off)).toEqual([rapidshyp])
    expect(offAppsNamed([route('delhivery', 'rapidshyp')], [delhivery])).toEqual([])
    expect(offAppsNamed([route('bluedart')], off)).toEqual([])
  })
})
