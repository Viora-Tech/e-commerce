/**
 * Array methods the phone's engine (Hermes) lacks, filled in once at start: without them the code
 * works in Node and crashes on the phone with "undefined is not a function". Expo Router uses
 * `toSpliced` itself.
 */
const FALLBACKS: Record<string, (this: unknown[], ...args: never[]) => unknown[]> = {
  toSorted(compare?: (a: unknown, b: unknown) => number) {
    return [...this].sort(compare)
  },
  toReversed() {
    return [...this].reverse()
  },
  toSpliced(...args: [number, number, ...unknown[]]) {
    const copy = [...this]
    copy.splice(...args)
    return copy
  },
}

/** Adds the missing ones to `proto`; what the engine already has is left alone. */
export function addArrayFallbacks(proto: object = Array.prototype): void {
  for (const [name, value] of Object.entries(FALLBACKS)) {
    if (!(name in proto)) {
      Object.defineProperty(proto, name, { value, writable: true, configurable: true })
    }
  }
}

addArrayFallbacks()
