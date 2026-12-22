import { describe, expect, it } from 'vitest'
import { isLightOnData } from '../src/video-play'

describe('isLightOnData', () => {
  it('keeps clips still with Data Saver on or on 2G', () => {
    expect(isLightOnData({ saveData: true, effectiveType: '4g' })).toBe(true)
    expect(isLightOnData({ effectiveType: '2g' })).toBe(true)
    expect(isLightOnData({ effectiveType: 'slow-2g' })).toBe(true)
  })

  it('plays on 3G and 4G, and where the browser does not say', () => {
    expect(isLightOnData({ saveData: false, effectiveType: '4g' })).toBe(false)
    expect(isLightOnData({ effectiveType: '3g' })).toBe(false)
    expect(isLightOnData(undefined)).toBe(false)
  })
})
