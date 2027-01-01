import { defaultTheme, type TemplateSection } from '@commerce/core/theme'
import { describe, expect, it } from 'vitest'
import { customizeContent } from '@/data/customize'
import type { CustomizeDoc } from './customize-doc'
import { describeStep, type UndoState, withoutEmptySteps } from './undo-steps'

const words = customizeContent.undoSteps
const labels: Record<string, string> = {
  Hero: 'Hero',
  Faq: 'FAQ',
  Heading: 'Heading',
  Group: 'Group',
}
const labelOf = (type: string) => labels[type] ?? type

const block = (type: string, id: string, props: object = {}): TemplateSection => ({
  type,
  props: { id, ...props },
})
const hero = (heading: object | null = { text: 'Hi' }, props: object = {}) =>
  block('Hero', 'hero', { content: heading ? [block('Heading', 'h1', heading)] : [], ...props })
const faq = block('Faq', 'faq')
const state = (content: TemplateSection[], more: Partial<UndoState> = {}): UndoState => ({
  data: { root: { props: {} }, content, zones: {} } as CustomizeDoc,
  settings: defaultTheme,
  ...more,
})
const step = (a: UndoState, b: UndoState) => describeStep(a, b, words, labelOf)

describe('describeStep', () => {
  it('names an edit by its section and block', () => {
    expect(step(state([hero()]), state([hero({ text: 'Hello' })]))).toBe('Changed Hero heading')
    expect(step(state([hero()]), state([hero(undefined, { pad: 1 })]))).toBe('Changed Hero')
  })

  it('tells adding, removing, hiding, showing and renaming', () => {
    const one = state([hero()])
    const two = state([hero(), faq])
    const hidden = state([hero(), block('Faq', 'faq', { _hidden: true })])
    expect(step(one, two)).toBe('Added FAQ')
    expect(step(two, one)).toBe('Removed FAQ')
    expect(step(state([hero(null)]), one)).toBe('Added Hero heading')
    expect(step(one, state([hero(null)]))).toBe('Removed Hero heading')
    expect(step(two, hidden)).toBe('Hid FAQ')
    expect(step(hidden, two)).toBe('Showed FAQ')
    expect(step(two, state([hero(), block('Faq', 'faq', { _name: 'Help' })]))).toBe('Renamed Help')
  })

  it('says which way a section moved, the selected one when two swapped', () => {
    const a = state([hero(), faq])
    expect(step(a, state([faq, hero()], { selected: 'faq' }))).toBe('Moved FAQ up')
    expect(step(a, state([faq, hero()], { selected: 'hero' }))).toBe('Moved Hero down')
    const third = block('Group', 'g')
    expect(step(state([hero(), faq, third]), state([third, hero(), faq]))).toBe('Moved Group up')
  })

  it('names the Theme settings group, and the scheme for colours', () => {
    const [first, ...rest] = defaultTheme.schemes
    if (!first) throw new Error('no schemes')
    const settings = { ...defaultTheme, schemes: [{ ...first, text: '#123456' }, ...rest] }
    expect(step(state([]), state([], { settings }))).toBe(`Colours: ${first.name}`)
    const css = { ...defaultTheme, customCss: 'a{}' }
    expect(step(state([]), state([], { settings: css }))).toBe('Custom CSS')
  })

  it('says nothing for a step that changed nothing', () => {
    expect(step(state([hero()]), state([hero()]))).toBeNull()
    // Nor for what a block works out on load, or its keys in another order.
    const menu = (props: object) => state([block('Group', 'g', props)])
    expect(step(menu({ a: 1, b: 2 }), menu({ b: 2, a: 1, resolved: { links: [] } }))).toBeNull()
    // The editor fills in a slot the saved block had no entry for.
    expect(step(state([hero()]), state([hero(undefined, { foot: [] })]))).toBeNull()
  })
})

describe('an imported section', () => {
  it('reads list items that have a type and no props as part of the section', () => {
    const imported = (title: string) =>
      state([block('Imported', 'imp', { blocks: [{ type: 'slide', settings: { title } }] })])
    expect(step(imported('One'), imported('One'))).toBeNull()
    expect(step(imported('One'), imported('Two'))).toBe('Changed Imported')
  })
})

describe('withoutEmptySteps', () => {
  const entry = (id: string | undefined, content: TemplateSection[], ui: object = {}) => ({
    id,
    state: { data: state(content).data, ui },
  })
  const loaded = (id: string, text: string) =>
    entry(id, [hero({ text }, { resolved: { products: [1, 2] } })])
  const opened = entry(undefined, [hero()])

  it('leaves nothing to undo after blocks load their data', () => {
    const first = loaded('a', 'Hi')
    const out = withoutEmptySteps([opened, first, loaded('b', 'Hi')], new Set())
    expect(out).toEqual([{ ...first, id: undefined }])
  })

  it('keeps each edit once, with a late load folded into it', () => {
    const out = withoutEmptySteps(
      [
        opened,
        loaded('load', 'Hi'),
        entry('edit', [hero({ text: 'Hello' })]),
        loaded('late', 'Hello'),
      ],
      new Set(),
    )
    expect(out.map((h) => h.id)).toEqual([undefined, 'edit'])
    expect(out[1]?.state).toEqual(loaded('late', 'Hello').state)
  })

  it('keeps Theme settings steps, and gives back the same list when every step is real', () => {
    const themed = entry('theme', [hero()], { themeSettings: defaultTheme })
    const list = [opened, themed, loaded('edit', 'Hello')]
    expect(withoutEmptySteps(list.slice(0, 1), new Set())).toHaveLength(1)
    const known = new Set<string>()
    expect(withoutEmptySteps([opened, themed], known)).toHaveLength(2)
    expect([...known]).toEqual(['theme'])
    expect(withoutEmptySteps(list, known)).toBe(list)
  })
})
