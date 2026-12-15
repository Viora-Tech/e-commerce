/** SOURCE OF TRUTH: which click leaves the page — WHAT: the in-admin link a click would follow away from this page, or null / WHY: LeaveGuard and the theme editor's leave dialog both ask before unsaved changes are lost, and must agree on what counts as leaving */

/** A click on an in-admin link that would leave this page; null for anything else. */
export function leavingHref(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return null
  }
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!a || a.target === '_blank' || a.hasAttribute('download')) return null
  const url = new URL(a.href, window.location.href)
  if (url.origin !== window.location.origin) return null
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    return null
  }
  return `${url.pathname}${url.search}${url.hash}`
}
