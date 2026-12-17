import type { ComponentConfig } from '@puckeditor/core'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import KitFormField, { type KitFormFieldProps } from '../src/components/blocks-kit/kit-form-field'
import KitSection, { type KitSectionProps } from '../src/components/blocks-kit/kit-section'
import BlocksGrid from '../src/components/blocks-theme/blocks-grid'
import BlocksGroup from '../src/components/blocks-theme/blocks-group'
import BlocksIcon from '../src/components/blocks-theme/blocks-icon'
import BlocksProductGrid from '../src/components/blocks-theme/blocks-product-grid'
import { createBlocksConfig } from '../src/puck-config'
import type { CardProduct } from '../src/types'

const draw = (node: ReactElement) => renderToStaticMarkup(node)
const content = ({ className }: { className?: string }) => <i className={className} />

const components = createBlocksConfig(async () => [], {}).components as unknown as Record<
  string,
  ComponentConfig | undefined
>
/** A block of the kit on the live shop, with what its page hands it. */
const block = (type: string, props: object = {}, metadata: object = {}) => {
  const config = components[type]
  if (!config?.render) throw new Error(`no ${type}`)
  const Render = config.render as (p: object) => ReactNode
  const puck = { metadata, isEditing: false }
  return renderToStaticMarkup(Render({ ...config.defaultProps, id: 'b1', puck, ...props }))
}

describe('settings added for the content pages', () => {
  it('opens a page with a glowing banner, and puts a line of its own in a card, only when asked', () => {
    expect(draw(<BlocksGroup content={content} surface="banner" />)).toContain('radial-gradient')
    expect(draw(<BlocksGroup content={content} surface="row" />)).toContain('bg-(--background)')
    expect(draw(<BlocksGroup content={content} />)).not.toMatch(/radial-gradient|border|bg-/)
  })

  it('marks the corner of a group and moves the card badge out from under it', () => {
    const marked = draw(<BlocksGroup content={content} mark=" S " />)
    expect(marked).toContain('>S</span>')
    expect(marked).toContain('[data-slot=badge]')
    for (const mark of [undefined, '', '  '])
      expect(draw(<BlocksGroup content={content} mark={mark} />)).not.toMatch(/<span|relative/)
  })

  it('numbers a product grid in two figures, kept from screen readers', () => {
    const products = ['a', 'b'].map((id) => ({
      id,
      title: id,
      handle: id,
      images: [],
    })) as unknown as CardProduct[]
    const grid = (numbered?: boolean) =>
      draw(
        <BlocksProductGrid
          content={() => null}
          hasCard
          products={products}
          numbered={numbered}
          editing={false}
        />,
      )
    expect(grid(true)).toMatch(/aria-hidden="true".*No\..*01.*02/)
    expect(grid()).not.toMatch(/No\.|group\/numbered/)
  })

  it('tints an icon square and gives a tablet its own columns only when asked', () => {
    expect(draw(<BlocksIcon icon="ruler" square />)).toContain('data-slot="icon-square"')
    expect(draw(<BlocksIcon icon="ruler" />)).not.toContain('<span')
    const plain = draw(<BlocksGrid content={content} columns={4} />)
    expect(draw(<BlocksGrid content={content} columns={4} tabletColumns={2} />)).not.toBe(plain)
  })

  it('draws a stage only over a picture', () => {
    const section = (props: Partial<KitSectionProps>) =>
      draw(
        <KitSection content={content} scheme="" wash={0} minHeight="none" {...(props as object)} />,
      )
    const backdrop = { url: '/desk.jpg', alt: '' }
    expect(section({ stage: true, backdrop })).toContain('justify-end')
    expect(section({ stage: true })).not.toContain('justify-end')
    expect(section({ backdrop })).not.toContain('justify-end')
  })
})

describe('form fields', () => {
  const field = (props: Partial<KitFormFieldProps>) =>
    draw(
      <KitFormField
        label="Budget (optional)"
        kind="other"
        input="text"
        options=""
        placeholder=""
        required={false}
        {...props}
      />,
    )

  it('saves an answer under its label, or the name chosen for it', () => {
    expect(field({})).toContain('name="contact[Budget (optional)]"')
    expect(field({ savedAs: 'Budget' })).toContain('name="contact[Budget]"')
  })

  it('sends a fixed answer unseen and starts a list on its first choice when asked', () => {
    const fixed = field({ label: 'Looking for', input: 'fixed', options: 'mouse' })
    expect(fixed).toContain('type="hidden" name="contact[Looking for]" value="mouse"')
    expect(fixed).not.toContain('<label')
    const list = { input: 'select', options: 'Not sure\nMouse' } as const
    expect(field({ ...list, firstChosen: true })).toContain('selected="">Not sure')
    expect(field(list)).toContain('disabled=""')
  })
})

describe('page blocks', () => {
  it('draw the page they are on, and nothing anywhere else', () => {
    const pageView = { title: 'Your choices', body: '<p>Words</p>' }
    expect(block('KitPageTitle', {}, { pageView })).toContain('Your choices')
    expect(block('KitPageText', {}, { pageView })).toContain('Words')
    for (const type of [
      'KitPageTitle',
      'KitPageText',
      'KitBlogTags',
      'KitBlogPosts',
      'KitArticleBack',
      'KitArticleTags',
      'KitArticleNeighbours',
    ])
      expect(block(type), type).toBe('')
  })

  it('tells where each step of a timeline is in words', () => {
    const entry = { when: '2026', title: 'Waimers 2.0', text: '', link: '', linkLabel: '' }
    const entries = [
      { ...entry, status: 'done' },
      { ...entry, title: 'Next', status: 'planned' },
    ]
    for (const layout of ['cards', 'line']) {
      const html = block('KitTimeline', { entries, layout, note: 'Dates are targets' })
      expect(html).toContain('Waimers 2.0')
      expect(html).toContain('Shipped')
      expect(html).toContain('Planned')
      expect(html).toContain('Dates are targets')
    }
    expect(block('KitTimeline', { entries: [] })).toBe('')
  })

  it('refuses a script in a timeline link', () => {
    const entries = [
      { when: '', title: 'A', status: 'now', link: 'javascript:alert(1)', linkLabel: 'Go' },
    ]
    expect(block('KitTimeline', { entries })).not.toContain('javascript:')
  })

  it('reads 404 as a heading even with no product pictures', () => {
    expect(block('KitPhotoWord', { word: '404' })).toMatch(/<h1[^>]*>404<\/h1>/)
  })

  it('asks for more than two pictures only for a product card that slides through them', async () => {
    const loadProduct = vi.fn(async () => null)
    const own = createBlocksConfig(async () => [], { loadProduct }).components as never as Record<
      string,
      ComponentConfig
    >
    const resolve = own.BlocksProductCard?.resolveData as (d: object, p: object) => Promise<unknown>
    const image = (props: object) => [{ type: 'BlocksCardImage', props }]
    const card = (props: object) =>
      resolve({ props: { productHandle: 'pad', content: image(props) } }, {})
    await card({ scrub: true, pictures: 4 })
    await card({})
    expect(loadProduct.mock.calls).toEqual([['pad', 4], ['pad']])
  })

  it('loads no products for the 404 twice when a page is resolved once', async () => {
    const loadProducts = vi.fn(async () => [])
    const own = createBlocksConfig(loadProducts, {}).components as never as Record<
      string,
      ComponentConfig
    >
    const resolve = own.KitPhotoWord?.resolveData as (d: object, p: object) => Promise<unknown>
    await resolve({ props: { word: '404', collection: '' } }, {})
    expect(loadProducts).toHaveBeenCalledTimes(1)
  })
})
