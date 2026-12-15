// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDesignOverlay, edgeAt, nestedBlockAt, outlineTarget } from './liquid-design-overlay'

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

describe('canvas outline size', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('follows the selected section when it grows and the page does not', () => {
    const observed = new Set<Element>()
    let resized = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(run: () => void) {
          resized = run
        }
        observe = (el: Element) => observed.add(el)
        unobserve = (el: Element) => observed.delete(el)
        disconnect = () => observed.clear()
      },
    )
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
      run()
      return 0
    })
    const doc = page()
    const footer = doc.querySelector('footer') as HTMLElement
    const hero = doc.getElementById('shopify-section-hero') as HTMLElement
    let height = 60
    footer.getBoundingClientRect = () => new DOMRect(0, 0, 800, height)
    const overlay = createDesignOverlay(doc, () => {})
    overlay.setEnabled(true)
    overlay.setSelected('bf')
    // The wrapper has no box of its own: the footer inside it is what is watched.
    expect(observed.has(footer)).toBe(true)
    const outlined = (px: number) =>
      [...doc.querySelectorAll<HTMLElement>('div')].some((el) => el.style.height === `${px}px`)
    expect(outlined(60)).toBe(true)
    height = 104
    resized()
    expect(outlined(104)).toBe(true)

    overlay.setSelected('hero')
    expect(observed.has(footer)).toBe(false)
    expect(observed.has(hero)).toBe(true)
  })
})

describe('canvas insert line', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('belongs to the edge the pointer is near, and to none in the middle of a section', () => {
    const box = { top: 100, bottom: 300 }
    expect(edgeAt('hero', box, 105, 12)).toEqual({ id: 'hero', side: 'top' })
    expect(edgeAt('hero', box, 292, 12)).toEqual({ id: 'hero', side: 'bottom' })
    expect(edgeAt('hero', box, 200, 12)).toBeNull()
  })

  it('shows near an edge only, and adds at that edge', () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = () => {}
        unobserve = () => {}
        disconnect = () => {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
      run()
      return 0
    })
    const doc = page()
    const hero = doc.getElementById('shopify-section-hero') as HTMLElement
    hero.getBoundingClientRect = () => new DOMRect(0, 100, 800, 200)
    const added: unknown[] = []
    const overlay = createDesignOverlay(
      doc,
      () => {},
      (edge) => added.push(edge),
    )
    const button = doc.querySelector<HTMLButtonElement>('button[aria-label="Add section"]')
    const line = button?.parentElement as HTMLElement
    const move = (clientY: number) =>
      doc
        .getElementById('plain')
        ?.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientY }))
    move(200)
    expect(line.style.display).toBe('none')
    move(104)
    expect(line.style.display).toBe('block')
    button?.click()
    expect(added).toEqual([{ id: 'hero', side: 'top' }])
    expect(line.style.display).toBe('none')
    overlay.destroy()
  })
})
