import { describe, expect, it } from 'vitest'
// A real config from packages/blocks (copy + types only, no React): the FAQ questions list.
import { faqSettings, questionsField } from '../../blocks/src/sections/faq-fields'
import { fromPuckConfig, type PuckConfigLike, parseFrontMatter } from '../src'

const parse = (text: string) => {
  const inner = text.split('\n').slice(1, -2).join('\n')
  return parseFrontMatter(inner, 2)
}

describe('fromPuckConfig', () => {
  it('turns a hero-like config into front matter that parses cleanly, keys unchanged', () => {
    const config: PuckConfigLike = {
      label: 'Hero carousel',
      fields: {
        heading: { type: 'text', label: 'Heading', contentEditable: true } as never,
        body: { type: 'richtext', label: 'Text' },
        image: {
          type: 'object',
          label: 'Picture',
          objectFields: { url: { type: 'text' }, alt: { type: 'text' } },
        },
        cta: {
          type: 'object',
          label: 'Button',
          objectFields: { label: { type: 'text' }, href: { type: 'text' } },
        },
        videoUrl: {
          type: 'text',
          label: 'Video',
          video: 'file',
          visibleIf: { field: 'kind', is: 'video' },
        },
        kind: {
          type: 'radio',
          label: 'Kind',
          options: [
            { label: 'Image', value: 'image' },
            { label: 'Video', value: 'video' },
          ],
        },
        autoplay: {
          type: 'radio',
          label: 'Autoplay',
          options: [
            { label: 'Yes', value: true },
            { label: 'No', value: false },
          ],
        },
        heightPx: { type: 'number', label: 'Height', min: 300, max: 900, step: 10 },
        gap: { type: 'number', label: 'Gap' },
        product: { type: 'text', label: 'Product', visibleIf: { field: 'kind', empty: false } },
        accentColour: { type: 'text', label: 'Accent' },
        content: { type: 'slot' },
        style: { type: 'object', objectFields: { pad: { type: 'number' } } },
        slides: {
          type: 'array',
          label: 'Slides',
          max: 6,
          arrayFields: {
            title: { type: 'text', label: 'Title' },
            link: { type: 'text', label: 'Link' },
          },
          defaultItemProps: { title: 'Slide' },
        },
      },
      defaultProps: {
        heading: 'Say "hi"',
        kind: 'image',
        autoplay: true,
        heightPx: 600,
        gap: 12,
        accentColour: '#ff0000',
      },
    }
    const { text, warnings } = fromPuckConfig('Hero', config)
    expect(text).toBe(
      [
        '---',
        'name: Hero carousel',
        'settings:',
        '  heading: text = "Say \\"hi\\""',
        '  body: richtext, label "Text"',
        '  image: image, label "Picture"',
        '  cta: link, label "Button"',
        '  videoUrl: video, label "Video", when kind is video',
        '  kind: select(image, video) = image',
        '  autoplay: checkbox = true',
        '  heightPx: range(300..900, step 10) = 600, label "Height"',
        '  gap: number = 12',
        '  product: product, when kind set',
        '  accentColour: color = "#ff0000", label "Accent"',
        '  # content: not converted (nested blocks (a slot))',
        '  # style: not converted (a object field)',
        'blocks:',
        '  slides: max 6',
        '    title: text = "Slide"',
        '    link: text',
        '---',
        '',
      ].join('\n'),
    )
    expect(warnings).toEqual([
      '"content" is nested blocks (a slot); not converted.',
      '"style" is a object field; not converted.',
    ])
    expect(parse(text).errors).toEqual([])
  })

  it('converts the real FAQ fields from packages/blocks', () => {
    const { text, warnings } = fromPuckConfig('FAQ', {
      fields: {
        ...faqSettings({ multiOpen: false, icon: 'plus' }),
        questions: questionsField(20),
      } as never,
      defaultProps: { openFirst: false, icon: 'plus' },
    })
    expect(warnings).toEqual([])
    expect(text).toContain('  openFirst: checkbox = false, label "Open the first item"')
    expect(text).toContain('  icon: select(plus, chevron) = plus')
    expect(text).toContain('  questions: max 20')
    expect(text).toContain('    answer: richtext')
    const { schema, errors } = parse(text)
    expect(errors).toEqual([])
    expect(schema.blocks[0]?.settings.map((s) => s.key)).toEqual(['question', 'answer'])
  })
})
