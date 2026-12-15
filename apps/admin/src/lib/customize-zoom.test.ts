import { describe, expect, it } from 'vitest'
import { deviceWidth, fitZoom, zoomLabel } from './customize-zoom'

describe('fitZoom', () => {
  it('scales a wide device down to the space, in whole percents, never above 100 %', () => {
    expect(fitZoom(1440, 864)).toBe(0.6)
    expect(fitZoom(1440, 1000)).toBe(0.69)
    expect(fitZoom(390, 900)).toBe(1)
  })

  it('stops at 25 % and treats an unmeasured space as 100 %', () => {
    expect(fitZoom(1440, 100)).toBe(0.25)
    expect(fitZoom(1440, 0)).toBe(1)
  })
})

describe('deviceWidth', () => {
  it('uses the picked width only while its device is shown', () => {
    expect(deviceWidth('desktop', null)).toBe(1440)
    expect(deviceWidth('desktop', { px: 1280, device: 'desktop' })).toBe(1280)
    expect(deviceWidth('mobile', { px: 1280, device: 'desktop' })).toBe(390)
  })
})

it('labels a zoom like the Figma readout', () => {
  expect(zoomLabel(0.6)).toBe('60 %')
})
