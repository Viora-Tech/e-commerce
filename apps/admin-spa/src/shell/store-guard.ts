import { isNoStoreError } from '@spa/lib/load-guards'
import { redirect } from '@tanstack/react-router'
import { routes } from '@/lib/routes'

/**
 * Runs a route loader's reads; when the API answers "no store to work in", sends the member to
 * the store picker, as the Next pages did with `orNoStore` + `redirect(routes.selectStore())`.
 * Every other error (and the router's own redirects and not-found) passes through.
 */
export async function storeGuard<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load()
  } catch (error) {
    if (isNoStoreError(error)) throw redirect({ href: routes.selectStore() })
    throw error
  }
}
