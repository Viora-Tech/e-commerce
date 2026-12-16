import { productMove, type UnboxFrame, unboxFrame, unboxPlace } from './unbox-timeline'

/** Pinned and played on a computer only, and never for a visitor who asks for less motion. */
const PLAYS = '(min-width: 47rem) and (prefers-reduced-motion: no-preference)'
/** From this wide the products end in an arc; under it, in an even row. */
const ARC = '(min-width: 68.75rem)'
/** How much of the way to the scroll position each frame goes. */
const EASING = 0.18
/** How far down the box the products start, so its front wall hides them. */
const SLOT = 0.72
const rows = '[data-slot="product-row"],[data-slot="product-grid"],[data-slot="product-carousel"]'

type Styles = Partial<Record<'transform' | 'opacity' | 'zIndex', string>>

function offsetIn(el: HTMLElement, root: HTMLElement) {
  let [x, y] = [0, 0]
  let node: HTMLElement | null = el
  while (node && node !== root) {
    x += node.offsetLeft
    y += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  return { x, y }
}

/** Everything inside a group, or the block itself: what comes in one after another. */
const wordsOf = (el: Element): HTMLElement[] => {
  const inner = el.matches('[data-slot="group"]') ? [...el.children] : []
  return (inner.length > 1 ? inner : [el]) as HTMLElement[]
}

/** How each part of the box moves at a frame, by its `data-unbox` name. */
export const BOX_PARTS: Record<string, (f: UnboxFrame) => Styles> = {
  box: (f) => ({
    transform: `translate3d(-50%, calc(${(1 - f.focus) * 90}px + ${f.fall * 130}svh), 0) scale(${0.82 + 0.18 * f.focus}) rotate(${f.fall * 7}deg) rotateX(7deg)`,
  }),
  lid: (f) => ({ transform: `rotateX(${f.open * -100}deg)` }),
  glow: (f) => ({ opacity: String(f.open * (1 - f.exit)) }),
  ribbon: (f) => ({ opacity: String(1 - Math.max(0, (f.untie - 0.55) / 0.45)) }),
  down: (f) => ({ transform: `translate3d(0, ${f.untie * -118}%, 0)` }),
  left: (f) => ({ transform: `translate3d(${f.untie * -128}%, 0, 0)` }),
  right: (f) => ({ transform: `translate3d(${f.untie * 128}%, 0, 0)` }),
  loopLeft: (f) => ({
    transform: `rotate(${-24 - f.untie * 46}deg) translate3d(${f.untie * -34}%, 0, 0) scaleX(${1 - f.untie * 0.75})`,
  }),
  loopRight: (f) => ({
    transform: `rotate(${24 + f.untie * 46}deg) translate3d(${f.untie * 34}%, 0, 0) scaleX(${1 - f.untie * 0.75})`,
  }),
  tailLeft: (f) => ({
    transform: `rotate(${-14 - f.untie * 26}deg) translate3d(${f.untie * -18}%, ${f.untie * 46}%, 0)`,
  }),
  tailRight: (f) => ({
    transform: `rotate(${14 + f.untie * 26}deg) translate3d(${f.untie * 18}%, ${f.untie * 46}%, 0)`,
  }),
  knot: (f) => ({
    transform: `scale(${1 - f.untie * 0.9}) rotate(${f.untie * 34}deg)`,
    opacity: String(1 - f.untie),
  }),
  tag: (f) => ({ opacity: String(f.tag) }),
}

/**
 * Plays the Unboxing around `host` with the page's scrolling, while the window is wide enough and
 * motion is wanted; else leaves the plain words, products and button alone. The answer stops it.
 */
export function playUnbox(host: HTMLElement): () => void {
  const stage = host.querySelector<HTMLElement>('[data-unbox="stage"]')
  const scene = host.querySelector<HTMLElement>('[data-unbox="scene"]')
  const box = host.querySelector<HTMLElement>('[data-unbox~="box"]')
  if (!stage || !scene || !box) return () => {}

  const touched = new Set<HTMLElement>()
  const set = (el: HTMLElement, styles: Styles) => {
    touched.add(el)
    Object.assign(el.style, styles)
  }
  const plays = window.matchMedia(PLAYS)
  const arc = window.matchMedia(ARC)
  const parts = [...scene.querySelectorAll<HTMLElement>('[data-unbox]')]
  const items = [...(scene.querySelector(rows)?.children ?? [])] as HTMLElement[]
  // What stands before the box in the stage comes in first, what stands after it last.
  const around = [...(stage.firstElementChild?.children ?? [])]
  const middle = around.findIndex((el) => el.contains(scene))
  const before = around.slice(0, Math.max(0, middle)).flatMap(wordsOf)
  const after = around.slice(middle + 1) as HTMLElement[]
  const details = items.map((item) => {
    const picture = item.querySelector('[data-card-media]')
    const card = item.querySelector('[data-slot="product-card"]')
    const inner = card?.children.length === 1 ? card.firstElementChild : card
    return [...(inner?.children ?? [])].filter((el) => !el.contains(picture)) as HTMLElement[]
  })

  let offsets: { dx: number; dy: number }[] = []
  let shown = -1
  let frame = 0
  let playing = false

  const draw = (p: number) => {
    const words = unboxFrame(p)
    // A link in the row that has the keyboard is shown in its place, not inside the box.
    const focused = scene.contains(document.activeElement)
    const f = focused ? unboxFrame(1) : words
    for (const part of parts)
      for (const name of (part.dataset.unbox ?? '').split(' '))
        if (BOX_PARTS[name]) set(part, BOX_PARTS[name](f))
    items.forEach((item, i) => {
      const place = unboxPlace(i, items.length)
      const move = productMove(f, place, offsets[i] ?? { dx: 0, dy: 0 }, arc.matches)
      set(item, { transform: move, zIndex: String(place.z) })
      for (const el of details[i] ?? [])
        set(el, {
          opacity: String(f.meta),
          transform: `translate3d(0, ${(1 - f.meta) * 10}px, 0)`,
        })
    })
    before.forEach((el, i) => {
      const come = i === 0 ? words.head : words.sub
      set(el, { opacity: String(come), transform: `translate3d(0, ${(1 - come) * 24}px, 0)` })
    })
    for (const el of after)
      set(el, {
        opacity: String(words.meta),
        transform: `translate3d(0, ${(1 - words.meta) * 16}px, 0)`,
      })
  }
  const wanted = () => {
    const span = host.offsetHeight - stage.offsetHeight
    return span > 0 ? Math.max(0, Math.min(1, -host.getBoundingClientRect().top / span)) : 0
  }
  const tick = () => {
    frame = 0
    const target = wanted()
    const step = (target - shown) * EASING
    shown = shown < 0 || Math.abs(target - shown) < 0.0002 ? target : shown + step
    draw(shown)
    if (shown !== target) frame = requestAnimationFrame(tick)
  }
  const handleScroll = () => {
    if (playing && !frame) frame = requestAnimationFrame(tick)
  }
  const measure = () => {
    const at = offsetIn(box, scene)
    offsets = items.map((item) => {
      const o = offsetIn(item, scene)
      return {
        dx: at.x - (o.x + item.offsetWidth / 2),
        dy: at.y + box.offsetHeight * SLOT - (o.y + item.offsetHeight / 2),
      }
    })
  }
  const start = () => {
    playing = plays.matches && items.length > 0
    cancelAnimationFrame(frame)
    frame = 0
    host.toggleAttribute('data-play', playing)
    if (playing) {
      measure()
      shown = -1
      tick()
    } else {
      for (const el of touched) Object.assign(el.style, { transform: '', opacity: '', zIndex: '' })
      touched.clear()
    }
  }
  const sizes = new ResizeObserver(start)

  start()
  sizes.observe(scene)
  plays.addEventListener('change', start)
  window.addEventListener('scroll', handleScroll, { passive: true })
  scene.addEventListener('focusin', handleScroll)
  scene.addEventListener('focusout', handleScroll)
  return () => {
    sizes.disconnect()
    cancelAnimationFrame(frame)
    plays.removeEventListener('change', start)
    window.removeEventListener('scroll', handleScroll)
    scene.removeEventListener('focusin', handleScroll)
    scene.removeEventListener('focusout', handleScroll)
  }
}
