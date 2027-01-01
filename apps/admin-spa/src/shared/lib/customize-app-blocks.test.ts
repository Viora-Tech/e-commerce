import { describe, expect, it } from 'vitest'
import { appBlockGlyph, blockApp } from './customize-app-blocks'

describe('blockApp', () => {
  it('names the app of an app block, installed or not', () => {
    expect(blockApp('emi-pay-later/EmiOffers')).toMatchObject({
      id: 'emi-pay-later',
      name: 'EMI & offers',
    })
  })

  it('is null for theme blocks and the built-in ones', () => {
    expect(blockApp('BlocksText')).toBeNull()
    expect(blockApp('core/PreorderCountdown')).toBeNull()
  })
})

it('gives each kind of app block its own glyph', () => {
  expect(appBlockGlyph('delhivery/DeliveryChecker')).toBe('delivery')
  expect(appBlockGlyph('emi-pay-later/EmiOffers')).toBe('payment')
  expect(appBlockGlyph('loyalty/Earn')).toBe('shapes')
})
