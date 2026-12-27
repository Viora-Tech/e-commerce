import { describe, expect, it } from 'vitest'
import { recipesIn, summaryFn, summaryRecipe, withSummaries } from './item-summary'

describe('summaryRecipe', () => {
  it('reads "first filled setting, else words"', () => {
    const fn = (item: Record<string, unknown>) => String(item.title || item.text || 'Slide')
    expect(summaryRecipe(fn)).toEqual({ keys: ['title', 'text'], fallback: 'Slide' })
  })

  it('keeps the item number as {n}', () => {
    const fn = (item: Record<string, unknown>, i = 0) => String(item.label || `Link ${i + 1}`)
    const recipe = summaryRecipe(fn)
    expect(recipe).toEqual({ keys: ['label'], fallback: 'Link {n}' })
    expect(summaryFn(recipe as never)({}, 4)).toBe('Link 5')
  })

  it('leaves out a summary it cannot make again', () => {
    const fn = (item: Record<string, unknown>) => String(item.title ?? '').toUpperCase() || 'X'
    expect(summaryRecipe(fn)).toBeNull()
  })
})

describe('recipesIn / withSummaries', () => {
  it('round-trips through JSON', () => {
    const fields = {
      slides: {
        type: 'array',
        getItemSummary: (item: Record<string, unknown>) => String(item.heading || 'Slide'),
        arrayFields: { heading: { type: 'text' } },
      },
    }
    const json = JSON.parse(JSON.stringify(recipesIn(fields)))
    expect(json.slides.summary).toEqual({ keys: ['heading'], fallback: 'Slide' })
    const back = withSummaries(json) as typeof fields
    expect(back.slides.getItemSummary({ heading: 'Sale' })).toBe('Sale')
    expect(back.slides.getItemSummary({})).toBe('Slide')
    expect(back.slides.arrayFields).toEqual({ heading: { type: 'text' } })
  })
})
