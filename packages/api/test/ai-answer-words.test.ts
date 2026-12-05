/** Ask AI accuracy (5 Dec): tools hand the model finished comparison and rate words. */
import { describe, expect, it } from 'vitest'
import { changeText, num, rateText } from '../src/services/ai/answer-words'
import { stockWords } from '../src/services/ai/stock-tools'

const rupees = (paise: number) => `₹${num(Math.round(paise / 100))}`

describe('answer words', () => {
  it('says a change in words with the amount and the percent', () => {
    expect(changeText(4_620_000, 4_120_000, rupees)).toBe('up ₹5,000 (12%)')
    expect(changeText(80, 100, num)).toBe('down 20 (20%)')
    expect(changeText(5, 5, num)).toBe('no change')
    expect(changeText(300, 0, num)).toBe('up 300 (nothing the time before)')
  })

  it('works out rates so the model never divides', () => {
    expect(rateText(52, 320)).toBe('16.3% (52 of 320)')
    expect(rateText(0, 40)).toBe('0% (0 of 40)')
    expect(rateText(3, 10, 'units')).toBe('30% (3 of 10 units)')
    expect(rateText(0, 0)).toBe('none (no orders)')
  })

  it('groups counts the Indian way', () => {
    expect(num(741162)).toBe('7,41,162')
  })

  it('splits low, out of stock and oversold', () => {
    expect(stockWords(3)).toBe('3 left')
    expect(stockWords(0)).toBe('out of stock')
    expect(stockWords(-2)).toBe('oversold by 2 (owed to buyers)')
  })
})
