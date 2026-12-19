import { createBlocksConfig } from '@commerce/blocks/puck'
import { renderBlock } from '@commerce/blocks/slots'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { editorSectionMetadata } from './editor-section-metadata'

describe('a section redrawn alone for the editor', () => {
  it('is drawn in design mode, so an empty Menu block keeps its "Pick a menu" hint', () => {
    let routeAsked = 0
    const metadata = editorSectionMetadata({}, undefined, () => {
      routeAsked++
      return undefined
    })
    expect(metadata.designMode).toBe(true)
    expect(metadata.product).toBeUndefined()
    expect(routeAsked).toBe(1)

    const components = createBlocksConfig(async () => []).components as never
    const footer = {
      type: 'BlocksFooter',
      props: {
        id: 'f',
        content: [{ type: 'BlocksMenu', props: { id: 'help', menu: '', heading: 'Help' } }],
      },
    }
    const puck = { metadata, isEditing: false }
    const html = renderToStaticMarkup(
      createElement(Fragment, null, renderBlock(footer, components, puck)),
    )
    expect(html).toContain('data-block-id="help"')
    expect(html).toContain('Pick a menu')
  })

  it('asks for the whole page when a block reads the listing, not when Puck copies the metadata', () => {
    let pageAsked = 0
    const metadata = editorSectionMetadata(
      {},
      undefined,
      () => undefined,
      () => {
        pageAsked++
        return undefined
      },
    )
    expect({ ...metadata }.designMode).toBe(true)
    expect(pageAsked).toBe(0)
    expect(metadata.browseView).toBeUndefined()
    expect(metadata.cartView).toBeUndefined()
    expect(metadata.pageView).toBeUndefined()
    expect(metadata.blogView).toBeUndefined()
    expect(pageAsked).toBe(4)
  })
})
