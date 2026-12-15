import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitUnbox from '../src/components/blocks-kit/kit-unbox'
import KitUnboxBox from '../src/components/blocks-kit/kit-unbox-box'
import { BOX_PARTS } from '../src/components/blocks-kit/unbox-play'
import { RIBBON } from '../src/components/blocks-kit/unbox-styles'
import { productMove, unboxFrame, unboxPlace } from '../src/components/blocks-kit/unbox-timeline'
import BlocksCardProvider from '../src/components/blocks-theme/blocks-card-provider'
import BlocksHeading from '../src/components/blocks-theme/blocks-heading'
import BlocksProductGrid from '../src/components/blocks-theme/blocks-product-grid'

const blocks = () => <i />
const offset = { dx: 300, dy: 400 }

describe('Unboxing film', () => {
  it('starts with a closed, tied box and ends with the box gone and everything in place', () => {
    const start = unboxFrame(0)
    expect(start).toMatchObject({ head: 0, sub: 0, meta: 0, open: 0, rise: 0, untie: 0, tag: 1 })
    const end = unboxFrame(1)
    expect(end).toMatchObject({ head: 1, sub: 1, meta: 1, open: 1, rise: 1, untie: 1, fall: 1 })
  })

  it('keeps the box until every product is placed', () => {
    expect(unboxFrame(0.84)).toMatchObject({ settle: 1, rise: 1, exit: 0 })
  })

  it('takes a product from inside the box to its place, bent into an arc when there is room', () => {
    const place = unboxPlace(0, 5)
    expect(productMove(unboxFrame(0.3), place, offset, true)).toContain('translate3d(300.0px, 400')
    expect(productMove(unboxFrame(1), place, offset, false)).toBe(
      'translate3d(0.0px, 0.0px, 0) rotate(0.00deg) scale(1.0000)',
    )
    expect(productMove(unboxFrame(1), place, offset, true)).toContain('rotate(-2.80deg)')
  })

  it('makes only a product just in the middle the big one', () => {
    expect([0, 1, 2, 3, 4].map((i) => unboxPlace(i, 5).hero)).toEqual([0, 0, 1, 0, 0])
    expect([0, 1, 2, 3].map((i) => unboxPlace(i, 4).hero)).toEqual([0, 0, 0, 0])
  })

  it('knows how every part of the ribbon comes off', () => {
    for (const part of RIBBON)
      for (const move of part.moves.split(' ')) expect(BOX_PARTS[move]).toBeTypeOf('function')
  })
})

describe('Unboxing blocks', () => {
  it('plays on the live page and holds still in the editor', () => {
    expect(renderToStaticMarkup(<KitUnbox content={blocks} length={2.2} />)).toContain('<span hid')
    const editor = renderToStaticMarkup(<KitUnbox content={blocks} length={2.2} editing />)
    expect(editor).not.toContain('<span hid')
  })

  it('draws the ribbon, the label and the mark only when they are set', () => {
    const box = (p: object) =>
      renderToStaticMarkup(<KitUnboxBox content={blocks} ribbon={false} tag="" {...p} />)
    expect(box({})).not.toMatch(/knot|data-unbox="tag"|<img/)
    expect(box({ ribbon: true, tag: '10% off', mark: { url: '/logo.png' } })).toMatch(
      /10% off.*logo\.png.*knot/,
    )
  })
})

describe('what the Unboxing added to other blocks', () => {
  it('draws products as one row that shares its width', () => {
    const grid = renderToStaticMarkup(
      <BlocksCardProvider value={{}}>
        <BlocksProductGrid
          content={blocks}
          hasCard
          products={[]}
          placeholders={3}
          layout="row"
          editing
        />
      </BlocksCardProvider>,
    )
    expect(grid.match(/flex-\[1_0_11\.25rem\]/g)).toHaveLength(3)
  })

  it('makes a heading as large as a title without making it one', () => {
    const plain = renderToStaticMarkup(<BlocksHeading text="New" size="h2" />)
    const big = renderToStaticMarkup(<BlocksHeading text="New" size="h2" big />)
    expect(big).toMatch(/^<h2.*md:text-5xl!/)
    expect(plain).not.toContain('text-5xl')
  })
})
