import { SIGNATURE_HEIGHT, SIGNATURE_WIDTH, type Signature } from '@commerce/core/contracts'

/*
 * A signature while it is drawn, kept inside what core accepts (`SignatureSchema`): whole numbers
 * inside the box, at most 60 strokes of 500 points and 4,000 points in all.
 */
const STROKES_MAX = 60
const STROKE_POINTS_MAX = 500
const POINTS_MAX = 4_000
/** A point nearer than this to the last one adds nothing to see. */
const STEP_MIN = 3

type Point = readonly [number, number]

const within = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)))
const inBox = ([x, y]: Point): [number, number] => [
  within(x, SIGNATURE_WIDTH),
  within(y, SIGNATURE_HEIGHT),
]
const isFull = (strokes: Signature) =>
  strokes.reduce((n, stroke) => n + stroke.length, 0) >= POINTS_MAX

export const startStroke = (strokes: Signature, point: Point): Signature =>
  strokes.length >= STROKES_MAX || isFull(strokes) ? strokes : [...strokes, [inBox(point)]]

/** The last stroke carried on to `point`; a very long one goes on as a new stroke from its end. */
export function addPoint(strokes: Signature, point: Point): Signature {
  const stroke = strokes.at(-1)
  const last = stroke?.at(-1)
  if (!stroke || !last || isFull(strokes)) return strokes
  const next = inBox(point)
  if (Math.hypot(next[0] - last[0], next[1] - last[1]) < STEP_MIN) return strokes
  if (stroke.length < STROKE_POINTS_MAX) return [...strokes.slice(0, -1), [...stroke, next]]
  return strokes.length < STROKES_MAX ? [...strokes, [last, next]] : strokes
}
