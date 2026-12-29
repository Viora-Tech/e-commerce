/** SOURCE OF TRUTH: "Lowest price in the last 30 days" on the shared Price — WHAT: the line shows under a rupee sale price when the product page passes `lowest30dPaise`, and never without a sale, without the value, or in a market currency / WHY: Preferences > Sale prices (off by default, 29 Dec 2026) */
import type { MarketPricing } from '@commerce/money'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import MoneyFormatProvider from '../src/components/money-format-provider'
import Price from '../src/components/price'

const USD: MarketPricing = { currency: 'USD', rate: 0.012, adjustmentBp: 0, rounding: 'x99' }
const LINE = 'Lowest price in the last 30 days'

describe('Price: lowest price in the last 30 days', () => {
  it('shows the line under a sale price', () => {
    const html = renderToStaticMarkup(
      <MoneyFormatProvider format="Rs. {{amount}}">
        <Price pricePaise={64_900} mrpPaise={99_900} lowest30dPaise={59_900} />
      </MoneyFormatProvider>,
    )
    expect(html).toContain(`<span class="price__lowest">${LINE}: Rs. 599.00</span>`)
  })

  it('shows nothing without a value, without a sale, or in a market currency', () => {
    const cases = [
      <Price key="none" pricePaise={64_900} mrpPaise={99_900} />,
      <Price key="nosale" pricePaise={64_900} mrpPaise={null} lowest30dPaise={59_900} />,
      <Price key="equal" pricePaise={64_900} mrpPaise={64_900} lowest30dPaise={59_900} />,
    ]
    for (const el of cases) {
      const html = renderToStaticMarkup(
        <MoneyFormatProvider format="Rs. {{amount}}">{el}</MoneyFormatProvider>,
      )
      expect(html).not.toContain(LINE)
    }
    const abroad = renderToStaticMarkup(
      <MoneyFormatProvider format="Rs. {{amount}}" pricing={USD}>
        <Price pricePaise={64_900} mrpPaise={99_900} lowest30dPaise={59_900} />
      </MoneyFormatProvider>,
    )
    expect(abroad).not.toContain(LINE)
  })
})
