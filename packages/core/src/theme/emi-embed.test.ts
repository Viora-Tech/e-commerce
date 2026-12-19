/** SOURCE OF TRUTH: EMI embed tests — WHAT: where the EMI offer shows, and old switches carried over / WHY: the offer must stay off until the merchant turns it on */
import { describe, expect, it } from 'vitest'
import { EMI_EMBED, emiPlacement, templateEmiHint, withCarriedEmi } from './emi-embed'
import { defaultTheme } from './schema'
import { emiRootAttrs } from './vars'

const withEmbed = (enabled: boolean, settings: Record<string, unknown> = {}) => ({
  ...defaultTheme,
  appEmbeds: { [EMI_EMBED]: { enabled, settings } },
})

describe('EMI offers embed', () => {
  it('shows the offer nowhere until the embed is on', () => {
    expect(emiPlacement(defaultTheme)).toEqual({ underPrice: false, onCards: false })
    expect(emiPlacement(withEmbed(false, { underPrice: true }))).toEqual({
      underPrice: false,
      onCards: false,
    })
  })

  it('shows it in both places when on, each one a setting', () => {
    expect(emiPlacement(withEmbed(true))).toEqual({ underPrice: true, onCards: true })
    expect(emiPlacement(withEmbed(true, { onCards: false }))).toEqual({
      underPrice: true,
      onCards: false,
    })
    expect(emiRootAttrs(withEmbed(true, { underPrice: false }))).toEqual({
      'data-card-emi': 'on',
      'data-emi-price': 'off',
    })
  })

  it('carries a theme’s old switches into the embed until it is saved', () => {
    // The product page hint on (Waimers): embed on, under the price only.
    expect(emiPlacement(withCarriedEmi(defaultTheme, true))).toEqual({
      underPrice: true,
      onCards: false,
    })
    const cardsOn = { ...defaultTheme, cards: { ...defaultTheme.cards, showEmi: true } }
    expect(emiPlacement(withCarriedEmi(cardsOn, false))).toEqual({
      underPrice: false,
      onCards: true,
    })
    // Neither on (unset is no longer on): nothing to carry.
    expect(withCarriedEmi(defaultTheme, false)).toBe(defaultTheme)
    // A saved embed wins over the old switches.
    const saved = withEmbed(false)
    expect(withCarriedEmi(saved, true)).toBe(saved)
  })

  it('reads the old hint only where the product template saved it on', () => {
    const main = (props: Record<string, unknown>) => ({
      root: {},
      content: [{ type: 'MainProduct', props }],
    })
    expect(templateEmiHint(main({ showEmiHint: true }))).toBe(true)
    expect(templateEmiHint(main({ showEmiHint: false }))).toBe(false)
    expect(templateEmiHint(main({}))).toBe(false)
    expect(templateEmiHint(null)).toBe(false)
    expect(templateEmiHint({ content: [{ type: 'Hero', props: { showEmiHint: true } }] })).toBe(
      false,
    )
  })
})
