import type { ServerPageData } from '@spa/lib/server-page'
import { useLoaderData } from '@tanstack/react-router'

/** What a Next server page returned in its route's loader (`lib/server-page.ts`). */
export default function ServerPageView() {
  // Hooks
  const data = useLoaderData({ strict: false }) as ServerPageData | undefined

  // Render logic
  return data?.element ?? null
}
