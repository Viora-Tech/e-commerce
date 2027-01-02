// A component the drawn cases must never reach (the phone picker is a hand-back in Rust).
export default function Never(): never {
  throw new Error('not drawn in a Rust case')
}
