import { describe, expect, it } from 'vitest'
import { cardOptions, withCardOption } from './customize-card-options'

const block = (type: string, props: Record<string, unknown> = {}) => ({
  type,
  props: { id: type, ...props },
})
const grid = (details: unknown[], image: Record<string, unknown> = { hover: 'swap' }) => ({
  content: [
    block('BlocksProductCard', {
      content: [block('BlocksCardImage', image), block('BlocksGroup', { content: details })],
    }),
  ],
})

describe('product grid card switches', () => {
  const props = grid([block('BlocksCardTitle', { showVendor: false }), block('BlocksCardRating')])

  it('reads them from the card, however deep the block sits', () => {
    expect(cardOptions(props)).toEqual({ brand: false, rating: true, secondPicture: true })
  })

  it('writes one switch and leaves the rest as it was', () => {
    const content = withCardOption(props.content, 'rating', false)
    expect(cardOptions({ content })).toEqual({ brand: false, rating: false, secondPicture: true })
    expect(content[0]?.props.id).toBe('BlocksProductCard')
    const back = withCardOption(content, 'secondPicture', false)
    expect(cardOptions({ content: back })?.secondPicture).toBe(false)
  })

  it('offers no switch for a block the card lacks, or a block with no card', () => {
    expect(cardOptions(grid([], { scrub: true }))).toEqual({
      brand: null,
      rating: null,
      secondPicture: null,
    })
    expect(cardOptions({ content: [block('BlocksText')] })).toBeNull()
  })
})
