/**
 * `next/headers` for the SPA: the browser's own cookies, and request headers as far as the
 * browser knows them. Each works awaited (Next 15+) and, for old call sites, directly.
 */

type CookieValue = { name: string; value: string }

/** Every cookie the page can read. */
function allCookies(): CookieValue[] {
  return document.cookie
    .split('; ')
    .filter(Boolean)
    .map((pair) => {
      const at = pair.indexOf('=')
      return { name: pair.slice(0, at), value: decodeURIComponent(pair.slice(at + 1)) }
    })
}

function jar() {
  return {
    get: (name: string) => allCookies().find((c) => c.name === name),
    getAll: (name?: string) => allCookies().filter((c) => !name || c.name === name),
    has: (name: string) => allCookies().some((c) => c.name === name),
    toString: () => document.cookie,
  }
}

/** Something that works both awaited and used straight away. */
function both<T extends object>(value: T): T & Promise<T> {
  return Object.assign(Promise.resolve(value), value)
}

export function cookies() {
  return both(jar())
}

export function headers() {
  const h = new Headers({
    cookie: document.cookie,
    host: location.host,
    'user-agent': navigator.userAgent,
    'accept-language': navigator.language,
  })
  return both(h)
}

export function draftMode() {
  return both({ isEnabled: false, enable: () => undefined, disable: () => undefined })
}
