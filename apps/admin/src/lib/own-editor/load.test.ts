import { isDirty, type TemplateData } from '@commerce/editor-core'
import { describe, expect, it } from 'vitest'
import { draftParts, openOwnPage } from './load'

const CONFIG = {
  components: {
    Header: { fields: { sticky: { type: 'radio' } }, defaultProps: { sticky: true } },
    Hero: {
      fields: { heading: { type: 'text' }, content: { type: 'slot' } },
      defaultProps: { heading: 'Welcome', content: [] },
    },
    Text: { fields: { text: { type: 'text' } }, defaultProps: { text: 'Words' } },
    Footer: { fields: {}, defaultProps: {} },
  },
}

const row = (content: TemplateData['content']) => ({
  data: { root: { props: {} }, content, zones: {} } as never,
})

describe('openOwnPage', () => {
  it('fills defaults before indexing, so a first open is not a change', () => {
    const { editor, parts } = openOwnPage(
      {
        header: row([{ type: 'Header', props: { id: 'Header-1' } }]),
        main: row([
          {
            type: 'Hero',
            props: { id: 'Hero-1', content: [{ type: 'Text', props: { id: 'Text-1' } }] },
          },
        ]),
        footer: row([{ type: 'Footer', props: { id: 'Footer-1' } }]),
      },
      CONFIG as never,
      false,
    )
    expect(isDirty(editor.store.get())).toBe(false)
    const hero = Object.values(editor.doc.nodes).find((n) => n.sid === 'Hero-1')
    expect(hero?.props.heading).toBe('Welcome')
    const text = Object.values(editor.doc.nodes).find((n) => n.sid === 'Text-1')
    // Slot blocks get their defaults too, at any depth.
    expect(text?.props.text).toBe('Words')
    // What the editor saves is what was opened: the draft rows compare as no change.
    expect(JSON.stringify(editor.save())).toBe(JSON.stringify(parts))
    expect(Object.keys(editor.doc.parts)).toEqual(['header', 'main', 'footer'])
  })

  it('keeps the saved copy apart from the drafts', () => {
    const { saved, parts } = openOwnPage(
      {
        header: row([]),
        main: {
          data: {
            root: { props: {} },
            content: [{ type: 'Text', props: { id: 'T', text: 'new' } }],
          },
          saved: {
            root: { props: {} },
            content: [{ type: 'Text', props: { id: 'T', text: 'old' } }],
          },
        } as never,
        footer: row([]),
      },
      CONFIG as never,
      false,
    )
    expect(parts.main?.content[0]?.props.text).toBe('new')
    expect(saved.main?.content[0]?.props.text).toBe('old')
  })
})

describe('draftParts', () => {
  it('gives the three rows a page saves to, resolved data stripped', () => {
    const parts = draftParts({ key: 'product', suffix: 'alt' }, {
      header: { root: { props: {} }, content: [] },
      main: {
        root: { props: {} },
        content: [{ type: 'Text', props: { id: 'T', resolved: { x: 1 } } }],
      },
    } as never)
    expect(parts.map((p) => [p.template, p.suffix])).toEqual([
      ['header', ''],
      ['product', 'alt'],
      ['footer', ''],
    ])
    expect(parts[1]?.data.content[0]?.props).toEqual({ id: 'T' })
    expect(parts[2]?.data.content).toEqual([])
  })
})
