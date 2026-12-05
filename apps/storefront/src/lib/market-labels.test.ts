import { describe, expect, it } from 'vitest'
import { currencySymbol, flagEmoji, regionName } from './market-labels'

describe('market pop-up labels', () => {
  it('draws the flag from the two-letter code', () => {
    expect(flagEmoji('US')).toBe('🇺🇸')
    expect(flagEmoji('in')).toBe('🇮🇳')
    expect(flagEmoji('USA')).toBe('')
    expect(flagEmoji('')).toBe('')
  })

  it('names the country in the page language, else English, else the code', () => {
    expect(regionName('US', 'en')).toBe('United States')
    expect(regionName('IN', 'not a tag!')).toBe('India')
    expect(regionName('IN', 'hi')).not.toBe('IN')
    expect(regionName('ZZ9', 'en')).toBe('ZZ9')
  })

  it('gives the narrow currency symbol, else the code', () => {
    expect(currencySymbol('USD', 'en')).toBe('$')
    expect(currencySymbol('INR', 'en')).toBe('₹')
    expect(currencySymbol('INR', 'hi')).toBe('₹')
    expect(currencySymbol('NOPE', 'en')).toBe('NOPE')
  })
})
