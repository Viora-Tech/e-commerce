/**
 * Where a form the merchant built opens (Forms app): `/forms/<slug>`, and `/forms/<slug>/submit`
 * where the page posts. The pages live under the internal segment `/-o/<storeId>`, outside the
 * store's theme, so no theme script or pixel runs on a form people fill in with company details.
 * Any other `/forms/...` path is the store's own, as before.
 */

/** Internal segment the form pages live under; never in a public URL. */
export const FORM_PREFIX = '/-o'

const FORM_PATH = /^\/forms\/([a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?)(\/submit)?$/

export const isFormPath = (pathname: string): boolean => FORM_PATH.test(pathname)

/** The internal path of a form link; null for any other path. */
export function formInternalPath(storeId: string, pathname: string): string | null {
  const [, slug, submit = ''] = FORM_PATH.exec(pathname) ?? []
  return slug ? `${FORM_PREFIX}/${storeId}/${slug}${submit}` : null
}

/** Sent with every form page: not searched or kept; the form is for the people given the link. */
export const FORM_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Robots-Tag', 'noindex, nofollow, noarchive'],
  ['Cache-Control', 'private, no-store'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
]
