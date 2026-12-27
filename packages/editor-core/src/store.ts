/**
 * SOURCE OF TRUTH: the editor's tiny store. WHAT get, set, subscribe to a slice (the listener
 * runs only when the selected value changes), batch several sets into one notification.
 * WHY each field subscribes to its own setting, so typing in one field re-renders only that
 * field (the 330 ms admin task). Framework free: React reads it with useSyncExternalStore.
 */

export type Listener<T> = (value: T, previous: T) => void
export type Equals<T> = (a: T, b: T) => boolean

export type Store<S> = {
  get(): S
  set(next: S | ((s: S) => S)): void
  /** Calls `listener` when `selector(state)` changes (by `equals`, default `Object.is`). */
  select<T>(selector: (s: S) => T, listener: Listener<T>, equals?: Equals<T>): () => void
  /** Every change, whole state. */
  subscribe(listener: (s: S) => void): () => void
  /** Runs `fn`; listeners hear once at the end, however many sets it made. */
  batch(fn: () => void): void
}

/** Equal when both are the same, or arrays/objects with the same items by `Object.is`. */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every((k) =>
    Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  )
}

type Sub<S> = { run(s: S): void }

export function createStore<S>(initial: S): Store<S> {
  let state = initial
  let depth = 0
  let pending = false
  const subs = new Set<Sub<S>>()
  const notify = () => {
    if (depth > 0) {
      pending = true
      return
    }
    pending = false
    for (const sub of [...subs]) sub.run(state)
  }
  return {
    get: () => state,
    set(next) {
      const value = typeof next === 'function' ? (next as (s: S) => S)(state) : next
      // The doc is changed in place (copy on write per node), so a set always notifies.
      state = value
      notify()
    },
    select(selector, listener, equals = Object.is) {
      let current = selector(state)
      const sub: Sub<S> = {
        run(s) {
          const value = selector(s)
          if (equals(value, current)) return
          const previous = current
          current = value
          listener(value, previous)
        },
      }
      subs.add(sub)
      return () => subs.delete(sub)
    },
    subscribe(listener) {
      const sub: Sub<S> = { run: listener }
      subs.add(sub)
      return () => subs.delete(sub)
    },
    batch(fn) {
      depth++
      try {
        fn()
      } finally {
        depth--
        if (depth === 0 && pending) notify()
      }
    },
  }
}
