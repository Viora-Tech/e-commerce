import { THEME_COOKIE, THEME_COOKIE_MAX_AGE_S } from './data/theme-toggle'
import type { ThemeMode } from './types'

/** Stamp the mode on <html> and remember it, so the next server render matches with no flash. */
export function applyThemeMode(mode: ThemeMode): void {
  const root = document.documentElement
  if (mode === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', mode)
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in Safari; this is a single first-party preference cookie.
  document.cookie = `${THEME_COOKIE}=${mode}; path=/; max-age=${THEME_COOKIE_MAX_AGE_S}; samesite=lax`
}

/** What the visitor is looking at now: the stamped mode, else what their device asks for. */
export function shownTheme(): 'dark' | 'light' {
  const own = document.documentElement.getAttribute('data-theme')
  if (own === 'dark' || own === 'light') return own
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}
