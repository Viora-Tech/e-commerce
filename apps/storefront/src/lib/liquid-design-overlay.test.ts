// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { revealBlock, revealInRow } from './liquid-design-boxes'
import {
  createDesignOverlay,
  edgeAt,
  nestedBlockAt,
  outlineTarget,
  pointedElement,
} from './liquid-design-overlay'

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
    // A grid's one card, drawn per product: the one pointed at.
    const help = doc.querySelector('nav')
    const twin = help?.cloneNode(true) as HTMLElement
    help?.after(twin)
    expect(outlineTarget(doc, 'bf', 'help', twin.firstElementChild)).toBe(twin)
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

describe('a product card under its stretched name link', () => {
  const rect = (top: number) => [new DOMRect(0, top, 100, 20)] as unknown as DOMRectList

  it('is the name only over its words, and the part beneath elsewhere', () => {
    document.body.innerHTML = '<p id="price">₹1</p><h3 id="name"><a id="a">Mouse</a></h3>'
    const [a, price] = ['a', 'price'].map((id) => document.getElementById(id) as HTMLElement)
    if (!a || !price) throw new Error('no card')
    a.getClientRects = () => rect(40)
    price.getClientRects = () => rect(0)
    document.elementsFromPoint = () => [a, price]
    const at = (clientY: number) => {
      const event = new MouseEvent('click', { clientX: 10, clientY })
      Object.defineProperty(event, 'target', { value: a })
      return pointedElement(event)?.id
    }
    expect(at(50)).toBe('a')
    expect(at(10)).toBe('price')
  })
})

describe('a block in a marquee row', () => {
  it('is scrolled to the middle of the row only when cut off', () => {
    document.body.innerHTML =
      '<div id="row" data-kit-row=""><i id="in"></i><i id="cut"></i></div><i id="out"></i>'
    const el = (id: string) => document.getElementById(id) as HTMLElement
    const scrollBy = vi.fn()
    Object.assign(el('row'), { scrollBy })
    el('row').getBoundingClientRect = () => new DOMRect(0, 0, 300, 40)
    el('in').getBoundingClientRect = () => new DOMRect(10, 0, 100, 40)
    el('cut').getBoundingClientRect = () => new DOMRect(600, 0, 100, 40)
    revealInRow(el('in'))
    revealInRow(el('out'))
    expect(scrollBy).not.toHaveBeenCalled()
    revealInRow(el('cut'))
    expect(scrollBy).toHaveBeenCalledWith({ left: 500, behavior: 'smooth' })
  })
})

describe('a block in something closed', () => {
  it('opens what holds it when it is picked', () => {
    document.body.innerHTML =
      '<dialog data-bk-drawer=""><details id="menu"><summary></summary><i id="row"></i></details></dialog>'
    const drawer = document.querySelector('dialog') as HTMLDialogElement
    const show = vi.fn()
    Object.assign(drawer, { show })
    revealBlock(document.getElementById('row'))
    expect((document.getElementById('menu') as HTMLDetailsElement).open).toBe(true)
    expect(show).toHaveBeenCalledOnce()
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
