import { describe, expect, it } from 'vitest'
import { hexToHsv, hsvToHex, normaliseHex } from './customize-colour'

describe('normaliseHex', () => {
  it('reads typed colours, empty as the theme colour, else not yet a colour', () => {
    expect(normaliseHex('1f1f21')).toBe('#1F1F21')
    expect(normaliseHex(' #e11d48 ')).toBe('#E11D48')
    expect(normaliseHex('')).toBe('')
    expect(normaliseHex('#12')).toBeNull()
    expect(normaliseHex('red')).toBeNull()
  })
})

describe('hexToHsv / hsvToHex', () => {
  it('goes round trip for the picker', () => {
    for (const hex of ['#6E33D9', '#FFFFFF', '#000000', '#E11D48', '#22C55E'])
      expect(hsvToHex(hexToHsv(hex))).toBe(hex)
  })

  it('reads pure hues and greys', () => {
    expect(hexToHsv('#FF0000')).toEqual({ h: 0, s: 1, v: 1 })
    expect(hexToHsv('#808080').s).toBe(0)
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00FF00')
  })
})
