import { describe, expect, it } from 'vitest'
import { canvasView, fitZoom, zoomLabel } from './customize-zoom'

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

describe('canvasView', () => {
  const view = {
    device: 'desktop',
    picked: null,
    mode: 'fit',
    roomWidth: 1600,
    full: false,
  } as const
  const laptop = { px: 1280, device: 'desktop' } as const

  it('fills a wide window at Fit, unless a width is picked', () => {
    expect(canvasView(view)).toEqual({ fullBleed: false, devicePx: 1600, zoom: 1 })
    expect(canvasView({ ...view, picked: laptop }).devicePx).toBe(1280)
    expect(canvasView({ ...view, mode: 1 }).devicePx).toBe(1440)
  })

  it('uses a picked width only while its device is shown', () => {
    expect(canvasView({ ...view, device: 'mobile', picked: laptop }).devicePx).toBe(390)
  })

  it('goes edge to edge in full view', () => {
    const full = canvasView({ ...view, picked: laptop, full: true, mode: 0.5 })
    expect(full).toEqual({ fullBleed: true, devicePx: 1600, zoom: 1 })
  })
})

it('labels a zoom like the Figma readout', () => {
  expect(zoomLabel(0.6)).toBe('60 %')
})
