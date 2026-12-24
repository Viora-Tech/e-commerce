import { type ComponentType, lazy, type ReactNode, Suspense } from 'react'

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> }

type DynamicOptions = {
  /** Shown while the chunk loads, like Next's `loading`. */
  loading?: (props: { isLoading?: boolean; error?: Error | null }) => ReactNode
  /** Ignored: everything renders in the browser. */
  ssr?: boolean
}

/** Next allows the loader to resolve to the component itself or a module with a default. */
function asModule<P>(loaded: Loaded<P>): { default: ComponentType<P> } {
  return typeof loaded === 'object' && 'default' in loaded ? loaded : { default: loaded }
}

/**
 * `next/dynamic` for the SPA: React.lazy plus Suspense, so lazily loaded dialogs and charts
 * stay in their own chunks.
 */
export default function dynamic<P extends object>(
  load: () => Promise<Loaded<P>>,
  options: DynamicOptions = {},
): ComponentType<P> {
  const Lazy = lazy(() => load().then(asModule))
  const fallback = options.loading ? options.loading({ isLoading: true, error: null }) : null
  return function DynamicComponent(props: P) {
    return (
      <Suspense fallback={fallback}>
        <Lazy {...(props as object as P)} />
      </Suspense>
    )
  }
}
