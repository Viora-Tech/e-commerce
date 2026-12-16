import type { api } from '@/lib/api-client'

/** A theme as the library and editor receive it, with its own signed preview token. */
export type ThemeItem = Awaited<ReturnType<typeof api.themes.list>>[number]

/** The storefront URL that renders exactly this theme (Preview button, thumbnails). */
export const previewUrl = (origin: string, token: string, path = '/'): string =>
  `${origin}${path}${path.includes('?') ? '&' : '?'}theme-preview=${encodeURIComponent(token)}`

/** The theme's preview link opened on one saved version (Version history › Preview). */
export const versionPreviewUrl = (
  origin: string,
  token: string,
  batchId: string,
  path = '/',
): string => `${previewUrl(origin, token, path)}&theme-version=${encodeURIComponent(batchId)}`

/** The store address and page a preview link opens, without its token (for a fresh link). */
export const previewAddress = (href: string): { origin: string; path: string } => {
  const url = new URL(href)
  url.searchParams.delete('theme-preview')
  return { origin: url.origin, path: `${url.pathname}${url.search}` }
}
