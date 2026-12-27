/** `@/lib/storefront-origin` for the SPA: the store origin the shell query already read. */
import { queryClient } from '@spa/lib/query-client'
import { shellQuery } from '@spa/lib/shell-queries'

export async function storefrontOrigin(): Promise<string> {
  const data = await queryClient.ensureQueryData(shellQuery())
  return data.storefrontUrl
}
