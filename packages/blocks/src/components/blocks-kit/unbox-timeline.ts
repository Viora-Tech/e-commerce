/**
 * The Unboxing's timeline: where everything is at `p`, how far the page has scrolled through it
 * (0 to 1). Waimers' theme's own numbers (`section-drop-reveal.css`); pure, so scrolling back is
 * exactly the same film backwards.
 *
 *   words   0.00 to 0.22      box arrives  0.06 to 0.28     ribbon off  0.10 to 0.23
 *   lid     0.24 to 0.48      products fly 0.40 to 0.70     settle      0.62 to 0.84
 *   box falls away 0.84 to 1  titles, prices and button 0.86 to 1
 */

const part = (p: number, from: number, length: number) =>
  Math.max(0, Math.min(1, (p - from) / length))
/** Even in and out, for words. */
const smooth = (e: number) => e * e * (3 - 2 * e)
/** Fast in, then easing to its place. */
const out3 = (e: number) => 1 - (1 - e) ** 3
const out4 = (e: number) => 1 - (1 - e) ** 4

export type UnboxFrame = {
  head: number
  sub: number
  meta: number
  settle: number
  focus: number
  /** The lid; goes a little past open and rocks back. */
  open: number
  rise: number
  exit: number
  fall: number
  untie: number
  tag: number
}

export function unboxFrame(p: number): UnboxFrame {
  const lid = part(p, 0.24, 0.24)
  const exit = part(p, 0.84, 0.16)
  return {
    head: part(p, 0, 0.14),
    sub: smooth(part(p, 0.08, 0.14)),
    meta: smooth(part(p, 0.86, 0.14)),
    settle: smooth(part(p, 0.62, 0.22)),
    focus: out3(part(p, 0.06, 0.22)),
    open: lid ** 3 * (lid * (lid * 6 - 15) + 10) + 0.9 * lid ** 3 * (1 - lid),
    rise: part(p, 0.4, 0.3),
    exit,
    fall: exit * exit,
    untie: out3(part(p, 0.1, 0.13)),
    tag: 1 - part(p, 0.16, 0.1),
  }
}

/** A product's place in the row: how far from the middle, and whether it is just in the middle. */
export type UnboxPlace = { fan: number; hero: 0 | 1; jit: number; z: number }

export function unboxPlace(index: number, count: number): UnboxPlace {
  const fan = index - (count - 1) / 2
  const hero = fan === 0 ? 1 : 0
  return { fan, hero, jit: (index % 3) * 0.03, z: Math.round(40 - Math.abs(fan) * 10) + hero * 5 }
}

/**
 * A product's transform: from inside the box (`dx`, `dy` px from its place in the row) up and out
 * to its place. `arc` bends the row, the middle one biggest; off on a narrow window.
 */
export function productMove(
  f: UnboxFrame,
  { fan, hero, jit }: UnboxPlace,
  { dx, dy }: { dx: number; dy: number },
  arc: boolean,
): string {
  const far = Math.abs(fan)
  const comp = arc ? 1 : 0
  const late = far * 0.055 + jit * 1.6
  const flight = Math.max(0, Math.min(1, (f.rise - late) / (1 - late)))
  const u = out4(flight)
  const bulge = flight * (1 - flight) * 4
  const restY = (far * 12 - hero * 14) * comp
  const restTurn = fan * 1.4 * comp
  const restSize = 1 - 0.05 * far * comp + 0.08 * hero * comp
  // Still in the box, they ride along as it arrives.
  const rideY = (1 - f.focus) * 90
  const rideSize = 1 - 0.18 * (1 - f.focus)
  const spin = fan * 7 + jit * 70
  const x = dx * (1 - u) + fan * bulge * 20
  const y = dy * (1 - u) + restY * u + rideY - bulge * 18
  const turn = restTurn + (spin - restTurn) * (1 - f.settle)
  const size = (0.55 + (restSize - 0.55) * u) * rideSize
  return `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${turn.toFixed(2)}deg) scale(${size.toFixed(4)})`
}
