/**
 * A marquee's speed following the page's scrolling, as Waimers' theme does (`marquee-motion.js`,
 * same numbers). Only the browser's own animations are touched: `updatePlaybackRate` keeps the
 * row where it is while its speed changes. With reduced motion there is no animation to change.
 */

/** The most a hard scroll speeds it up, and the scrolling (px a frame) that earns it. */
const MAX_RATE = 14
const FULL_SCROLL = 20
/** How much of the way to the wanted speed each frame goes. */
const EASING = 0.12
const SETTLED = 0.01
/** Smaller moves the other way are a trackpad settling, not a change of mind. */
const TURN = 4

/** The speed a frame's scrolling asks for; `direction` is which way the page last went. */
export function wantedRate(scrolled: number, direction: 1 | -1): number {
  const boost = Math.sqrt(Math.min(Math.abs(scrolled) / FULL_SCROLL, 1))
  return direction * (1 + boost * (MAX_RATE - 1))
}

/** Starts following for the moving parts of `row`; the answer stops it. */
export function followScroll(row: HTMLElement): () => void {
  const moving = () =>
    row
      .getAnimations({ subtree: true })
      .filter((a) => (a as CSSAnimation).animationName?.startsWith('marquee'))
  let rate = 1
  let direction: 1 | -1 = 1
  let lastY = window.scrollY
  let frame = 0
  let seen = false

  const apply = (next: number) => {
    for (const a of moving()) a.updatePlaybackRate(next)
  }
  const tick = () => {
    frame = 0
    const scrolled = window.scrollY - lastY
    lastY = window.scrollY
    if (Math.abs(scrolled) >= TURN) direction = scrolled > 0 ? 1 : -1
    if (scrolled === 0) direction = 1
    rate += (wantedRate(scrolled, direction) - rate) * EASING
    const settled = scrolled === 0 && Math.abs(rate - 1) < SETTLED
    if (settled) rate = 1
    apply(rate)
    if (!settled && seen) frame = requestAnimationFrame(tick)
  }
  const handleScroll = () => {
    if (seen && !frame) frame = requestAnimationFrame(tick)
  }
  const watcher = new IntersectionObserver(
    ([entry]) => {
      seen = entry?.isIntersecting === true
      row.toggleAttribute('data-away', !seen)
      lastY = window.scrollY
      if (!seen) {
        rate = 1
        apply(1)
      }
    },
    { rootMargin: '100px' },
  )
  watcher.observe(row)
  window.addEventListener('scroll', handleScroll, { passive: true })
  return () => {
    watcher.disconnect()
    window.removeEventListener('scroll', handleScroll)
    cancelAnimationFrame(frame)
  }
}
