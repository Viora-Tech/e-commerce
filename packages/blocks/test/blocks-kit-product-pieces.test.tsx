import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import KitProductLink from '../src/components/blocks-kit/kit-product-link'
import KitProductPicture from '../src/components/blocks-kit/kit-product-picture'
import BlocksBadge from '../src/components/blocks-theme/blocks-badge'
import BlocksGroup from '../src/components/blocks-theme/blocks-group'
import {
  type ProductScope,
  ProductScopeContext,
} from '../src/components/blocks-theme/blocks-product-scope'
import BlocksText from '../src/components/blocks-theme/blocks-text'

const pictures = [
  { url: '/a.jpg', alt: 'Front' },
  { url: '/b.jpg', alt: 'Back' },
]
const within = (scope: object | null, node: React.ReactNode) =>
  renderToStaticMarkup(
    scope ? <ProductScopeContext value={scope as ProductScope}>{node}</ProductScopeContext> : node,
  )
const scope = { product: { handle: 'pad', title: 'Pad' }, images: pictures }
const picture = <KitProductPicture id="p" ratio="square" ground second />
const link = <KitProductLink label="Shop now" variant="dark" />

describe('the Product block pieces', () => {
  it('draw nothing without a product', () => {
    expect(within(null, picture)).toBe('')
    expect(within(null, link)).toBe('')
  })

  it('show the product and its second picture on hover, and open its page', () => {
    const html = within(scope, picture)
    expect(html).toContain('src="/a.jpg"')
    expect(html).toContain('src="/b.jpg"')
    expect(within({ ...scope, images: pictures.slice(0, 1) }, picture)).not.toContain(
      'group-hover/pic:[&amp;_img]:opacity-0',
    )
    expect(within(scope, link)).toContain('href="/products/pad"')
  })
})

describe('a Text block with a paragraph size', () => {
  it('draws as before until one is chosen', () => {
    const plain = renderToStaticMarkup(<BlocksText body="<p>Hi</p>" preset="p" />)
    expect(plain).toContain('text-sm leading-relaxed font-normal text-(--muted-foreground)')
    expect(renderToStaticMarkup(<BlocksText body="<p>Hi</p>" preset="p" look="normal" />)).toBe(
      plain,
    )
    const eyebrow = renderToStaticMarkup(
      <BlocksText body="<p>Hi</p>" preset="p" look="eyebrow" tone="accent" />,
    )
    expect(eyebrow).toContain('uppercase text-(--primary)')
  })
})

describe('a card that stands out', () => {
  it('has a thicker edge and a light round it only when asked', () => {
    const group = (props = {}) => renderToStaticMarkup(<BlocksGroup content={null} {...props} />)
    expect(group({ stripe: false, beam: false })).toBe(group())
    expect(group({ stripe: true })).toContain('border-l-[0.1875rem]!')
    expect(group({ beam: true })).toContain('motion-safe:before:animate-[bk-beam')
  })

  it('tells a state with a dot, and keeps the other Badge looks', () => {
    const badge = (variant?: 'success' | 'secondary') =>
      renderToStaticMarkup(<BlocksBadge text="Shipping now" variant={variant} />)
    expect(badge('success')).toContain('bg-current')
    expect(badge('secondary')).not.toContain('bg-current')
    expect(badge()).toContain('bg-(--primary)')
  })
})
