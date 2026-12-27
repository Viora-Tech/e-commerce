/**
 * Async server components inside a page's tree (Home's "Store health", Settings' storage cards)
 * cannot render in the browser as they are: React would call them again on every render and
 * get a new promise each time. The `admin-spa:async-server-components` plugin in vite.config.ts
 * wraps each one with `serverComponent`: the first render starts its work, later renders reuse
 * that promise through `use()`, until a refresh or the next page load clears the cache.
 */
import { type ReactNode, use } from 'react'

const cache = new Map<string, Promise<ReactNode>>()

/** Plain props only in the key: elements, functions and other objects are left out. */
function keyOf(id: string, props: object): string {
  return `${id}:${JSON.stringify(props, (k, v) =>
    k === 'children' || typeof v === 'function' || (v && typeof v === 'object' && '$$typeof' in v)
      ? undefined
      : v,
  )}`
}

export function serverComponent<P extends object>(
  render: (props: P) => Promise<ReactNode>,
  id: string,
) {
  return function ServerComponent(props: P): ReactNode {
    const key = keyOf(id, props)
    let pending = cache.get(key)
    if (!pending) {
      pending = render(props)
      cache.set(key, pending)
    }
    return use(pending)
  }
}

/** Forget what they read: `router.refresh()` and each page load start them afresh. */
export function clearServerComponents(): void {
  cache.clear()
}
