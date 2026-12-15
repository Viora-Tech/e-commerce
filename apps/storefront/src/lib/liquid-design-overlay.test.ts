// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { nestedBlockAt, outlineTarget } from './liquid-design-overlay'

function page() {
  document.body.innerHTML = `
    <div id="shopify-section-bf" style="display:contents">
      <footer data-block-id="bf" data-bk-root="">
        <div data-block-id="top"><nav data-block-id="help"><a id="link">Help</a></nav></div>
      </footer>
    </div>
    <div id="shopify-section-hero"><div data-block-id="slide"><span id="plain">x</span></div></div>`
  return document
}

describe('canvas outline for nested Blocks theme blocks', () => {
  it('goes round the picked nested block, else the section', () => {
    const doc = page()
    expect(outlineTarget(doc, 'bf', 'help')?.dataset.blockId).toBe('help')
    expect(outlineTarget(doc, 'bf', null)?.id).toBe('shopify-section-bf')
    expect(outlineTarget(doc, 'bf', 'bf')?.id).toBe('shopify-section-bf')
    expect(outlineTarget(doc, 'bf', 'gone')?.id).toBe('shopify-section-bf')
    // Other sections' list blocks keep the section outline.
    expect(outlineTarget(doc, 'hero', 'slide')?.id).toBe('shopify-section-hero')
  })

  it('finds the nested block under the pointer, only inside a Blocks theme section', () => {
    const doc = page()
    expect(nestedBlockAt(doc.getElementById('link'))).toBe('help')
    expect(nestedBlockAt(doc.querySelector('footer'))).toBeNull()
    expect(nestedBlockAt(doc.getElementById('plain'))).toBeNull()
  })
})
