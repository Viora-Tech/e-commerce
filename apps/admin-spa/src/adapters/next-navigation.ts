/**
 * `next/navigation` for the SPA, on TanStack Router. Admin components import this module
 * unchanged (vite.config.ts aliases it), so the same file runs in both admins. It also stands in
 * for `@/lib/navigation`, the neutral module screens moved off Next import instead (serverSwaps in
 * vite.config.ts): keep the two exporting the same names.
 *
 * Next's `router.refresh()` re-renders server components; here the page's data lives in
 * TanStack Query, so refresh re-fetches the active queries and re-runs the route loaders.
 */

import { queryClient } from '@spa/lib/query-client'
import { clearServerComponents } from '@spa/lib/server-component'
import {
  notFound as tanstackNotFound,
  redirect as tanstackRedirect,
  useLocation,
  useParams as useTanstackParams,
  useRouter as useTanstackRouter,
} from '@tanstack/react-router'

type NavigateOptions = { scroll?: boolean }

export type AppRouterInstance = {
  push: (href: string, options?: NavigateOptions) => void
  replace: (href: string, options?: NavigateOptions) => void
  back: () => void
  forward: () => void
  refresh: () => void
  prefetch: (href: string) => void
}

/** Re-reads the data the page shows: Next's refresh, without a server render. */
export function refreshPage(router: ReturnType<typeof useTanstackRouter>): void {
  clearServerComponents()
  void queryClient.invalidateQueries()
  void router.invalidate()
}

/** An absolute URL to another origin, or an API route: leave the SPA. */
function external(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//') || href.startsWith('/api/')
}

export function useRouter(): AppRouterInstance {
  const router = useTanstackRouter()
  const go = (href: string, replace: boolean, options?: NavigateOptions) => {
    if (external(href)) return void window.location[replace ? 'replace' : 'assign'](href)
    void router.navigate({ href, replace, resetScroll: options?.scroll ?? true })
  }
  return {
    push: (href, options) => go(href, false, options),
    replace: (href, options) => go(href, true, options),
    back: () => router.history.back(),
    forward: () => router.history.forward(),
    refresh: () => refreshPage(router),
    prefetch: (href) => {
      if (!external(href)) void router.preloadRoute({ href } as never).catch(() => undefined)
    },
  }
}

export function usePathname(): string {
  return useLocation({ select: (l) => l.pathname })
}

/** Next's ReadonlyURLSearchParams: the raw query string, read as strings. */
export function useSearchParams(): URLSearchParams {
  const searchStr = useLocation({ select: (l) => l.searchStr })
  return new URLSearchParams(searchStr)
}

export function useParams<T extends Record<string, string | string[]>>(): T {
  return useTanstackParams({ strict: false } as never) as T
}

export function useSelectedLayoutSegment(): string | null {
  const segments = usePathname().split('/').filter(Boolean)
  return segments[0] ?? null
}

export function useSelectedLayoutSegments(): string[] {
  return usePathname().split('/').filter(Boolean)
}

/** Throws like Next: caught by the router when thrown from a loader or beforeLoad. */
export function redirect(href: string): never {
  throw tanstackRedirect({ href })
}

export function permanentRedirect(href: string): never {
  throw tanstackRedirect({ href, statusCode: 308 })
}

export function notFound(): never {
  throw tanstackNotFound()
}

export const RedirectType = { push: 'push', replace: 'replace' } as const
export type ReadonlyURLSearchParams = URLSearchParams
