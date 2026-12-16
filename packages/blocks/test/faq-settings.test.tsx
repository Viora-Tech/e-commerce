import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import Faq from '../src/components/sections/faq'
import FaqAccordion from '../src/components/sections/faq-accordion'
import FaqSplit from '../src/components/sections/kit/faq-split'
import { blocksKitAccordion } from '../src/sections/blocks-kit-accordion'
import { faqSettings } from '../src/sections/faq-fields'

const items = [
  { question: 'One?', answer: '<p>1</p>' },
  { question: 'Two?', answer: '<p>2</p>' },
]
const count = (html: string, what: RegExp) => (html.match(what) ?? []).length
const base = { heading: 'Questions', items }
const split = {
  ...base,
  text: '',
  contactHeading: '',
  contact: { label: '', href: '' },
  editing: false,
}

describe('questions lists (frame 70)', () => {
  it('a list saved before the settings opens nothing and lets several open', () => {
    for (const html of [
      renderToStaticMarkup(<Faq {...base} />),
      renderToStaticMarkup(<FaqSplit {...split} />),
    ]) {
      expect(count(html, /<details[^>]* open/g)).toBe(0)
      expect(count(html, /<details[^>]* name=/g)).toBe(0)
    }
  })

  it('opens only the first one, and keeps one open at a time with a shared name', () => {
    for (const html of [
      renderToStaticMarkup(<Faq {...base} openFirst multiOpen={false} />),
      renderToStaticMarkup(<FaqSplit {...split} openFirst multiOpen={false} />),
    ]) {
      expect(count(html, /<details[^>]* open/g)).toBe(1)
      expect(new Set(html.match(/ name="[^"]+"/g)).size).toBe(1)
      expect(count(html, / name="/g)).toBe(2)
    }
  })

  it('FAQ accordion loads with the first answer shown', () => {
    const html = renderToStaticMarkup(<FaqAccordion {...base} intro="" openFirst icon="chevron" />)
    expect(count(html, /aria-expanded="true"/g)).toBe(1)
    expect(html).toContain('rotate-180')
  })

  it('says what an unset setting does', () => {
    const fields = faqSettings({ multiOpen: true, icon: 'chevron' })
    expect([fields.openFirst.unset, fields.multiOpen.unset, fields.icon.unset]).toEqual([
      false,
      true,
      'chevron',
    ])
  })
})

describe('Accordion block: Open the first item', () => {
  const resolve = (props: object, changed: object) =>
    (
      blocksKitAccordion().KitAccordion.resolveData as unknown as (
        data: object,
        params: object,
      ) => { props: { content: { props: { open: boolean } }[] } }
    )({ props }, { changed }).props.content.map((c) => c.props.open)
  const rows = (...open: boolean[]) =>
    open.map((o) => ({ type: 'KitAccordionItem', props: { open: o } }))

  it('opens the first row, shuts it when turned off, and leaves others alone', () => {
    expect(resolve({ openFirst: true, content: rows(false, true) }, {})).toEqual([true, true])
    expect(resolve({ openFirst: false, content: rows(true, false) }, { openFirst: true })).toEqual([
      false,
      false,
    ])
    expect(resolve({ content: rows(true, false) }, {})).toEqual([true, false])
  })
})
