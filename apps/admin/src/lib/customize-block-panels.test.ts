import type { TemplateSection } from '@commerce/core/theme'
import { describe, expect, it } from 'vitest'
import {
  carouselControls,
  columnsFor,
  evenPadding,
  findInside,
  otherMainHeading,
  panelFields,
  quoteCards,
  quoteLayout,
  quoteStars,
  quoteTitle,
  reviewCards,
  withNewIds,
  withProps,
  withQuoteStars,
  withReviews,
  withSaved,
} from './customize-block-panels'
import type { CustomizeDoc } from './customize-doc'

const node = (type: string, id: string, props: Record<string, unknown> = {}): TemplateSection => ({
  type,
  props: { id, ...props },
})
const quote = (id: string, body: string, author: string) =>
  node('BlocksGroup', id, {
    content: [
      node('KitRating', `${id}-stars`),
      node('BlocksText', `${id}-quote`, { body }),
      node('BlocksText', `${id}-name`, { body: `<p>${author}</p>` }),
    ],
  })
const quotes = () => [
  node('BlocksHeading', 'h', { text: 'Loved' }),
  node('BlocksGrid', 'grid', {
    columns: 3,
    gap: 24,
    content: [quote('q1', '<p>Best glasspad I have used</p>', 'Arjun'), quote('q2', 'Fast', '')],
  }),
]
const docOf = (...content: TemplateSection[]) =>
  ({ root: { props: {} }, content, zones: {} }) as unknown as CustomizeDoc

describe('block panels (frames 92 to 101)', () => {
  it('knows which types have a panel', () => {
    expect(panelFields('BlocksButton')).toContain('label')
    expect(panelFields('BlocksFaq')).toBeNull()
    expect(panelFields('toString')).toBeNull()
  })

  it('keeps a saved choice the panel does not offer', () => {
    const options = [{ value: 'default' }, { value: 'link' }]
    expect(withSaved(options, 'link', (v) => v)).toHaveLength(2)
    expect(withSaved(options, 'raised', (v) => v).at(-1)).toEqual({
      value: 'raised',
      label: 'raised',
    })
  })

  it('takes a setting away instead of saving it as undefined', () => {
    expect(withProps(node('A', 'a', { x: 1 }), { x: undefined, y: 2 }).props).toEqual({
      id: 'a',
      y: 2,
    })
  })

  it('finds another main heading, never itself or a hidden one', () => {
    const hero = node('BlocksHero', 'hero', {
      content: [node('BlocksHeading', 'h1', { size: 'h1' })],
    })
    const own = node('BlocksHeading', 'own', { size: 'h3', level: 'h1' })
    const group = node('BlocksRichText', 'text', { content: [own] })
    expect(otherMainHeading(docOf(hero, group), 'own')?.props.id).toBe('hero')
    expect(otherMainHeading(docOf(group), 'own')).toBeNull()
    const hidden = withProps(hero, { _hidden: true })
    expect(otherMainHeading(docOf(hidden, group), 'own')).toBeNull()
    // A bigger look with a lower level is no main heading.
    const big = node('BlocksHeading', 'big', { size: 'h1', level: 'h2' })
    expect(otherMainHeading(docOf(big, group), 'own')).toBeNull()
  })

  it('reads one padding only when every side has it', () => {
    expect(evenPadding({ top: 8, bottom: 8, left: 8, right: 8 })).toBe(8)
    expect(evenPadding(undefined)).toBe(0)
    expect(evenPadding({ top: 8, bottom: 8, left: 0, right: 0 })).toBeNull()
  })

  it('adds empty columns and only ever takes empty ones away', () => {
    const column = node('BlocksGroup', '', { content: [] })
    const full = node('BlocksGroup', 'a', { content: [node('BlocksText', 't')] })
    const four = columnsFor([full, full], 4, column)
    expect(four).toHaveLength(4)
    expect(four[2]?.props.id).not.toBe(four[3]?.props.id)
    expect(columnsFor(four, 2, column)).toEqual([full, full])
    expect(columnsFor([full, full, full], 2, column)).toHaveLength(3)
  })

  it('names a quote by its first words and who said it', () => {
    const [first, second] = (quoteCards(quotes()) as TemplateSection).props
      .content as TemplateSection[]
    expect(quoteTitle(first as TemplateSection)).toBe('“Best glasspad I ha…” · Arjun')
    expect(quoteTitle(second as TemplateSection)).toBe('“Fast”')
  })

  it('turns the quotes into a carousel and back, cards and count kept', () => {
    const carousel = quoteLayout(quotes(), 'grid', 'carousel')
    expect(carousel[1]).toMatchObject({ type: 'KitCarousel', props: { id: 'grid', perView: 3 } })
    const back = quoteLayout(carousel, 'grid', 'grid')
    expect(back[1]).toMatchObject({ type: 'BlocksGrid', props: { columns: 3, gap: 24 } })
    expect(back[1]?.props.content).toEqual(quotes()[1]?.props.content)
  })

  it('hides and shows every quote’s stars', () => {
    const off = withQuoteStars(quotes(), false)
    expect(quoteStars(quotes())).toBe(true)
    expect(quoteStars(off)).toBe(false)
    expect(withQuoteStars(off, true)).toEqual(quotes())
    expect(quoteStars([])).toBeNull()
  })

  it('puts store reviews in the quotes’ place and brings the quotes back', () => {
    const content = quotes()
    const cards = quoteCards(content) as TemplateSection
    const fresh = node('KitReviewCards', 'reviews')
    const on = withReviews(content, true, cards, fresh)
    expect(on.map((b) => b.props.id)).toEqual(['h', 'grid', 'reviews'])
    expect(reviewCards(on)?.props.id).toBe('reviews')
    expect(findInside(on, ['BlocksGrid'])).toBeNull()
    const off = withReviews(on, false, quoteCards(on) as TemplateSection, fresh)
    expect(reviewCards(off)).toBeNull()
    expect(off[1]).toEqual(content[1])
    const again = withReviews(off, true, quoteCards(off) as TemplateSection, fresh)
    expect(again.filter((b) => b.type === 'KitReviewCards')).toHaveLength(1)
  })

  it('gives a section’s starting block and all inside it new ids', () => {
    const made = { type: 'BlocksGroup', props: { content: [{ type: 'BlocksText', props: {} }] } }
    const copy = withNewIds(made)
    expect(copy.props.id).toMatch(/^BlocksGroup-/)
    expect((copy.props.content as TemplateSection[])[0]?.props.id).toMatch(/^BlocksText-/)
  })

  it('reads arrows and dots as one choice', () => {
    expect(carouselControls({ arrows: true, dots: true })).toBe('both')
    expect(carouselControls({ arrows: true })).toBe('arrows')
    expect(carouselControls({ dots: true })).toBe('dots')
    expect(carouselControls({})).toBe('none')
  })
})
