import { describe, expect, it } from 'vitest'
import { createCustomizeConfig } from './customize-config'
import { type CustomizeDoc, HEADER_ZONE, normalizeDoc } from './customize-doc'

const lexical = (text: string) => ({
  root: {
    type: 'root',
    format: '',
    indent: 0,
    version: 1,
    direction: 'ltr',
    children: [
      {
        type: 'paragraph',
        format: '',
        indent: 0,
        version: 1,
        direction: 'ltr',
        textFormat: 0,
        textStyle: '',
        children: [
          { type: 'text', text, format: 1, detail: 0, mode: 'normal', style: '', version: 1 },
        ],
      },
    ],
  },
})

describe('normalizeDoc', () => {
  it('hands Puck HTML for body copy the retired Lexical field saved, slots and zones included', () => {
    const doc: CustomizeDoc = {
      root: { props: {} },
      content: [
        { type: 'RichText', props: { id: 'rt', heading: 'Story', body: lexical('Hello') } },
        {
          type: 'Group',
          props: {
            id: 'g',
            content: [
              { type: 'Text', props: { id: 't', body: JSON.stringify(lexical('Nested')) } },
            ],
          },
        },
      ],
      zones: { [HEADER_ZONE]: [] },
    }
    const out = normalizeDoc(doc, createCustomizeConfig())
    expect(out.content[0]?.props.body).toBe('<p><strong>Hello</strong></p>')
    expect(out.content[0]?.props.heading).toBe('Story')
    const group = out.content[1]?.props.content as { props: { body: unknown } }[] | undefined
    const nested = group?.[0]
    expect(nested?.props.body).toBe('<p><strong>Nested</strong></p>')
  })

  it('fills the defaults of blocks inside slots too, so their controls show the value drawn', () => {
    const doc: CustomizeDoc = {
      root: { props: {} },
      content: [
        {
          type: 'BlocksFooter',
          props: {
            id: 'f',
            content: [
              {
                type: 'BlocksGroup',
                props: { id: 'g', content: [{ type: 'BlocksText', props: { id: 't' } }] },
              },
            ],
          },
        },
      ],
      zones: {},
    }
    const out = normalizeDoc(doc, createCustomizeConfig())
    type Node = { props: Record<string, unknown> }
    const group = ((out.content[0]?.props.content ?? []) as Node[])[0]
    expect(group?.props).toMatchObject({ id: 'g', direction: 'column', width: 'fit' })
    const text = ((group?.props.content ?? []) as Node[])[0]
    expect(text?.props).toMatchObject({
      id: 't',
      width: 'fit',
      maxWidth: 'none',
      alignment: 'left',
      preset: 'p',
    })
  })

  it('leaves HTML and plain strings as they are', () => {
    const doc: CustomizeDoc = {
      root: { props: {} },
      content: [{ type: 'RichText', props: { id: 'rt', body: '<p>Already</p>' } }],
      zones: {},
    }
    expect(normalizeDoc(doc, createCustomizeConfig()).content[0]?.props.body).toBe('<p>Already</p>')
  })

  // #1049: an imported theme saved before the switches existed shows our extras off.
  const product = (props: Record<string, unknown>): CustomizeDoc => ({
    root: { props: {} },
    content: [{ type: 'MainProduct', props: { id: 'mp', ...props } }],
    zones: {},
  })

  it('starts our product-page extras off on an imported theme, keeping what was saved', () => {
    const out = normalizeDoc(product({ showTaxNote: true }), createCustomizeConfig(), true)
    expect(out.content[0]?.props).toMatchObject({
      showEmiHint: false,
      showTaxNote: true,
      showSaving: false,
      showUpiPrice: false,
      showDispatchLine: false,
      showDeliveryEstimate: false,
      // Everything else still takes the section's own defaults.
      showStockBar: true,
    })
  })

  it('keeps them on for our own themes', () => {
    const out = normalizeDoc(product({}), createCustomizeConfig())
    expect(out.content[0]?.props).toMatchObject({ showEmiHint: true, showSaving: true })
  })
})
