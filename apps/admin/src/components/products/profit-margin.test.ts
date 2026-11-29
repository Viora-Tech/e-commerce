import { describe, expect, it } from 'vitest'
import { profitMarginText } from './profit-margin'

const money = (paise: number) => `₹${paise / 100}`

describe('profitMarginText', () => {
  it('works out profit and margin from price and cost', () => {
    expect(profitMarginText('10999', '8999', money, '—')).toEqual({
      profit: '₹2000',
      margin: '18.2%',
    })
  })

  it('shows the empty glyph when there is no cost', () => {
    expect(profitMarginText('10999', '', money, '—')).toEqual({ profit: '—', margin: '—' })
    expect(profitMarginText('10999', '  ', money, '—')).toEqual({ profit: '—', margin: '—' })
  })

  it('shows the empty glyph when there is no price', () => {
    expect(profitMarginText('', '500', money, '—')).toEqual({ profit: '—', margin: '—' })
  })

  it('shows a loss as a negative profit', () => {
    expect(profitMarginText('100', '150', money, '—')).toEqual({ profit: '₹-50', margin: '-50%' })
  })
})
