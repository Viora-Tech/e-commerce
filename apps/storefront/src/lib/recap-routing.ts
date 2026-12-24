/**
 * Where a customer opens their Year recap (the Year recap app): `/recap/<token>`, and
 * `/recap/<token>/card` for the share card picture. The pages live under the internal segment
 * `/-r/<storeId>`, outside the store's theme, so no theme script, pixel or analytics runs where
 * the token is in the address. Any other `/recap/...` path is the store's own, as before.
 */

/** Internal segment the recap pages live under; never in a public URL. */
export const RECAP_PREFIX = '/-r'

/** `<customer or sample>.<year>.<expires>.<mac>` (`packages/core/src/recap/link.ts`). */
const RECAP_PATH =
  /^\/recap\/((?:[0-9a-f-]{36}|sample-full|sample-one)\.\d{4}\.\d{10,15}\.[A-Za-z0-9_-]{43})(\/card)?$/

export const isRecapPath = (pathname: string): boolean => RECAP_PATH.test(pathname)

/** The internal path of a recap link; null for any other path. */
export function recapInternalPath(storeId: string, pathname: string): string | null {
  const [, token, card = ''] = RECAP_PATH.exec(pathname) ?? []
  return token ? `${RECAP_PREFIX}/${storeId}/${token}${card}` : null
}

/** Sent with every recap page: not searched, not kept, and the address not passed on. */
export const RECAP_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  ['Cache-Control', 'private, no-store'],
  ['Referrer-Policy', 'no-referrer'],
]

/** A path for the logs: a recap link's token is taken out. */
export const withoutRecapToken = (path: string): string =>
  path.replace(/(\/recap\/|\/-r\/[^/]+\/)[^/?#]+/g, '$1…')
