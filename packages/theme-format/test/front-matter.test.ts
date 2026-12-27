import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { defaultsOf, parseFrontMatter, parseSectionFile, presetContent } from '../src'

const fm = (lines: string[]) => parseFrontMatter(lines.join('\n'), 2)

describe('parseFrontMatter', () => {
  it('reads every setting type with defaults, labels and options', () => {
    const { schema, errors } = fm([
      'name: Hero',
      'description: "Big picture: heading and button"',
      'limit: 3',
      'settings:',
      '  heading: text = "New arrivals", placeholder "Type a heading"',
      '  note: textarea',
      '  body: richtext = "<p>Hi \\"you\\"</p>"',
      '  columns: number(1..6) = 4',
      '  height: range(300..900, step 50, unit "px") = 600',
      '  show_badge: checkbox = true, label "Show the badge", info "Small round label"',
      '  align: select(left, center "Middle", right) = center',
      '  cols: select(2, 3, 4) = 4',
      '  background: color = "#ffffff"',
      '  image: image',
      '  button: link',
      '  product: product',
      '  collection: collection = "all"',
      '  menu: menu = "main-menu"',
      '  video: video, when image not set_x',
      '  textPosition: select(left, right) = left, when show_badge is true',
    ])
    expect(errors.filter((e) => !e.message.includes('set_x'))).toEqual([])
    expect(schema.name).toBe('Hero')
    expect(schema.description).toBe('Big picture: heading and button')
    expect(schema.limit).toBe(3)
    const by = Object.fromEntries(schema.settings.map((s) => [s.key, s]))
    expect(by.heading).toMatchObject({
      type: 'text',
      label: 'Heading',
      default: 'New arrivals',
      placeholder: 'Type a heading',
      line: 6,
    })
    expect(by.body?.default).toBe('<p>Hi "you"</p>')
    expect(by.height).toMatchObject({ min: 300, max: 900, step: 50, unit: 'px', default: 600 })
    expect(by.show_badge).toMatchObject({
      label: 'Show the badge',
      info: 'Small round label',
      default: true,
    })
    expect(by.align?.options).toEqual([
      { value: 'left', label: 'Left' },
      { value: 'center', label: 'Middle' },
      { value: 'right', label: 'Right' },
    ])
    expect(by.cols?.options?.[0]).toEqual({ value: 2, label: '2' })
    expect(by.textPosition).toMatchObject({
      label: 'Text position',
      visibleIf: { field: 'show_badge', is: true },
    })
    expect(defaultsOf(schema.settings)).toMatchObject({
      heading: 'New arrivals',
      cols: 4,
      menu: 'main-menu',
    })
  })

  it('reads blocks with limits and presets with block lists and settings', () => {
    const { schema, errors } = fm([
      'name: FAQ',
      'settings:',
      '  heading: text = "Questions"',
      'blocks: max 30',
      '  question: max 20, label "Question"',
      '    title: text = "Delivery?"',
      '    answer: richtext',
      '  contact:',
      '    button: link',
      'presets:',
      '  - FAQ: question, question, contact',
      '    heading = "Ask us"',
      '  - "Odd: name"',
    ])
    expect(errors).toEqual([])
    expect(schema.maxBlocks).toBe(30)
    expect(schema.blocks.map((b) => [b.type, b.label, b.max, b.settings.length])).toEqual([
      ['question', 'Question', 20, 2],
      ['contact', 'Contact', undefined, 1],
    ])
    expect(schema.presets).toMatchObject([
      { name: 'FAQ', blocks: ['question', 'question', 'contact'], settings: { heading: 'Ask us' } },
      { name: 'Odd: name', blocks: [] },
    ])
    expect(presetContent(schema)).toEqual({
      settings: { heading: 'Ask us' },
      blocks: [
        { type: 'question', settings: { title: 'Delivery?' } },
        { type: 'question', settings: { title: 'Delivery?' } },
        { type: 'contact', settings: {} },
      ],
    })
  })

  it('says what is wrong in plain words, with line and column', () => {
    const { errors } = fm([
      'name: Hero',
      'settings:',
      '  heading: picture',
      '  title: text = Hello',
      '  title: text',
      '  on: checkbox = "yes"',
      '  size: range(10..5)',
      '\tbad: text',
      '   odd: text',
      '  layout: select() = x',
      '  height: range(0..10) = 20',
      '  image: image = "x.jpg"',
      '  c: color = "red"',
      '  t: text = "open',
      'colour: red',
      '  late: text',
    ])
    const at = (line: number) =>
      errors.filter((e) => e.line === line).map((e) => `${e.column} ${e.message}`)
    expect(at(4)[0]).toBe(
      '12 "picture" is not a setting type. Use one of: text, textarea, richtext, number, range, checkbox, select, color, image, link, product, collection, menu, video.',
    )
    expect(at(5)).toEqual(['17 The default for a text setting must be text in double quotes.'])
    // The first "title" was refused (its default), so this one is not a repeat.
    expect(at(6)).toEqual([])
    expect(at(7)).toEqual(['18 The default for a checkbox must be true or false.'])
    expect(at(8)[0]).toContain('largest number must be bigger')
    expect(at(9)).toEqual(['1 Indent with spaces, not tabs.'])
    expect(at(10)).toEqual(['4 Indent with 2 spaces per level.'])
    expect(at(11)).toEqual(['18 A select needs at least one choice: select(a, b).'])
    expect(at(12)).toEqual(['26 The default 20 is outside 0..10.'])
    expect(at(13)[0]).toContain('A picture setting cannot have a default')
    expect(at(14)[0]).toContain('A colour must look like "#1a2b3c"')
    expect(at(15)[0]).toContain('no closing quote')
    expect(at(16)[0]).toContain('"colour" is not a key here')
    expect(at(17)[0]).toContain('This line is indented, but it is not under settings:')
  })

  it('checks names used across the schema', () => {
    const { errors } = fm([
      'settings:',
      '  a: text, when ghost is 1',
      '  a: textarea',
      'blocks:',
      '  slide: min 3, max 2',
      '  slide:',
      'presets:',
      '  - P: slide, nope',
      '    missing = 1',
    ])
    const msgs = errors.map((e) => `${e.line}: ${e.message}`)
    expect(msgs).toEqual([
      '2: Every section needs a name. Add a line like: name: Hero',
      '3: "when ghost": there is no setting called "ghost".',
      '4: "a" is listed twice. Each setting needs its own name.',
      '6: "slide": min is bigger than max.',
      '7: The block kind "slide" is listed twice.',
      '9: Preset "P": there is no block kind called "nope".',
      '9: Preset "P": there is no setting called "missing"',
    ])
  })

  it('ignores comments but keeps # inside quotes', () => {
    const { schema, errors } = fm([
      '# a section',
      'name: Hero # the name',
      'settings:',
      '  c: color = "#112233" # white',
    ])
    expect(errors).toEqual([])
    expect(schema.name).toBe('Hero')
    expect(schema.settings[0]?.default).toBe('#112233')
  })
})

describe('the examples in docs/theme-format.md', () => {
  const doc = readFileSync(new URL('../../../docs/theme-format.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const files = [...doc.matchAll(/```html\n(---\n[\s\S]*?)```/g)].map((m) => m[1] as string)

  it('has the first look plus three full examples', () => {
    expect(files.length).toBe(4)
  })

  it.each(files.map((f, i) => [i, f] as const))('example %i parses with no errors', (_i, file) => {
    const parsed = parseSectionFile(file)
    expect(parsed.errors).toEqual([])
    expect(parsed.schema.name).not.toBe('')
    expect(parsed.body).toMatch(/^</)
  })
})
