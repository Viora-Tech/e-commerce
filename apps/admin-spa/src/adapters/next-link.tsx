import { Link as RouterLink } from '@tanstack/react-router'
import { parseSearch } from '@spa/lib/search-params'
import type { AnchorHTMLAttributes, Ref } from 'react'

type Href = string | { pathname?: string; query?: Record<string, string>; hash?: string }

type NextLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: Href
  replace?: boolean
  scroll?: boolean
  /** Next's prefetch: `false` stays off, anything else preloads the route's code on hover. */
  prefetch?: boolean | 'auto' | null
  shallow?: boolean
  passHref?: boolean
  legacyBehavior?: boolean
  locale?: string | false
  ref?: Ref<HTMLAnchorElement>
}

/** Next's `{ pathname, query }` form as one string. */
function toHref(href: Href): string {
  if (typeof href === 'string') return href
  const query = href.query ? `?${new URLSearchParams(href.query)}` : ''
  return `${href.pathname ?? ''}${query}${href.hash ? `#${href.hash}` : ''}`
}

/** A link the SPA router should not take: another origin, a new tab, a download, an API route. */
function leavesApp(href: string, props: { target?: string; download?: unknown }): boolean {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(href) ||
    href.startsWith('//') ||
    href.startsWith('#') ||
    href.startsWith('/api/') ||
    props.target === '_blank' ||
    props.download !== undefined
  )
}

/**
 * `next/link` for the SPA, on TanStack Router's Link (client navigation, active-state free).
 * The admin's own wrapper (components/layout/link.tsx) imports this unchanged.
 */
export default function NextLink({
  href,
  replace,
  scroll,
  prefetch,
  shallow: _shallow,
  passHref: _passHref,
  legacyBehavior: _legacy,
  locale: _locale,
  ...props
}: NextLinkProps) {
  // Render logic
  const to = toHref(href)
  if (leavesApp(to, props)) return <a href={to} {...props} />
  const url = new URL(to, window.location.href)
  return (
    <RouterLink
      to={url.pathname as never}
      search={parseSearch(url.search) as never}
      hash={url.hash.slice(1) || undefined}
      replace={replace}
      resetScroll={scroll ?? true}
      preload={prefetch === false ? false : 'intent'}
      {...props}
    />
  )
}
