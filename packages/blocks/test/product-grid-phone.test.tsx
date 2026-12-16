import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import BlocksProductGrid from '../src/components/blocks-theme/blocks-product-grid'

const draw = (phoneColumns: number | 'carousel') =>
  renderToStaticMarkup(
    <BlocksProductGrid
      content={() => null}
      hasCard
      products={[]}
      placeholders={4}
      editing
      phoneColumns={phoneColumns}
    />,
  )

describe('product grid on a phone', () => {
  it('keeps one and two columns as they were', () => {
    expect(draw(1)).toContain('gap-(--grid-gap) grid-cols-1 md:grid-cols-3')
    expect(draw(2)).toContain('gap-(--grid-gap) grid-cols-2 md:grid-cols-3')
    expect(draw(2)).not.toContain('max-md:flex')
  })

  it('becomes one sideways row, still a grid on a computer', () => {
    expect(draw('carousel')).toContain('max-md:flex')
    expect(draw('carousel')).toContain('md:grid-cols-3 lg:grid-cols-4')
  })
})
