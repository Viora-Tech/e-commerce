import { describe, expect, it } from 'vitest'
import { normaliseHex } from './customize-colour'

describe('normaliseHex', () => {
  it('reads typed colours, empty as the theme colour, else not yet a colour', () => {
    expect(normaliseHex('1f1f21')).toBe('#1F1F21')
    expect(normaliseHex(' #e11d48 ')).toBe('#E11D48')
    expect(normaliseHex('')).toBe('')
    expect(normaliseHex('#12')).toBeNull()
    expect(normaliseHex('red')).toBeNull()
  })
})
