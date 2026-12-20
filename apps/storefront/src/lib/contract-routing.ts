/**
 * Where a company reads and signs a contract (Customers › Companies in the admin):
 * `/contract/<token>`, and `/contract/<token>/pdf` for the copy to read later. The pages live
 * under the internal segment `/-k/<storeId>`, outside the store's theme, so no theme script,
 * pixel or analytics runs where the token is in the address. Any other `/contract/...` path is
 * the store's own, as before.
 */

/** Internal segment the contract pages live under; never in a public URL. */
export const CONTRACT_PREFIX = '/-k'

const CONTRACT_PATH = /^\/contract\/([A-Za-z0-9_-]{43})(\/pdf)?$/

export const isContractPath = (pathname: string): boolean => CONTRACT_PATH.test(pathname)

/** The internal path of a contract link; null for any other path. */
export function contractInternalPath(storeId: string, pathname: string): string | null {
  const [, token, pdf = ''] = CONTRACT_PATH.exec(pathname) ?? []
  return token ? `${CONTRACT_PREFIX}/${storeId}/${token}${pdf}` : null
}

/** Sent with every contract page: not searched, not kept, and the address not passed on. */
export const CONTRACT_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  ['Cache-Control', 'private, no-store'],
  ['Referrer-Policy', 'no-referrer'],
]

/** A path for the logs: a contract link's token is taken out. */
export const withoutContractToken = (path: string): string =>
  path.replace(/(\/contract\/|\/-k\/[^/]+\/)[A-Za-z0-9_-]{43}/g, '$1…')
