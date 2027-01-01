'use client'

import {
  type ComponentType,
  createElement,
  lazy,
  type ReactNode,
  Suspense,
  useSyncExternalStore,
} from 'react'

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> }

type LazyPartOptions = {
  /**
   * false: never rendered on the server (Next's `dynamic(..., { ssr: false })`). The server and
   * the hydration pass show `loading`; the part loads from the first render after hydration.
   */
  ssr?: boolean
  /** Shown while the part's chunk loads (and on the server when `ssr` is false). */
  loading?: () => ReactNode
}

const subscribe = () => () => {}

/** False on the server and during hydration, true afterwards (and always in the admin SPA). */
function useInBrowser(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
}

/** The loader may resolve to the component itself or to a module with a default export. */
function asModule<P>(loaded: Loaded<P>): { default: ComponentType<P> } {
  return typeof loaded === 'object' && 'default' in loaded ? loaded : { default: loaded }
}

/**
 * A part loaded in its own chunk the first time it renders, for both admins: `React.lazy` in a
 * `Suspense` with the `loading` fallback. It replaces `next/dynamic` in shared screens, whose
 * `ssr: false` and preloading only work when the Next compiler sees `next/dynamic` itself.
 *
 * ```ts
 * const Chart = lazyPart(() => import('./chart-plot'), { ssr: false, loading: () => <ChartLoading /> })
 * ```
 */
export function lazyPart<P extends object>(
  load: () => Promise<Loaded<P>>,
  options: LazyPartOptions = {},
): ComponentType<P> {
  const Lazy = lazy(() => load().then(asModule))
  return function LazyPart(props: P) {
    const inBrowser = useInBrowser()
    const fallback = options.loading ? options.loading() : null
    if (options.ssr === false && !inBrowser) return fallback
    return createElement(Suspense, { fallback }, createElement(Lazy, props))
  }
}
