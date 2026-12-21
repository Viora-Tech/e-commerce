import { type ReactNode, Suspense } from 'react'
import PageStyles from './page-styles'

type AfterShellProps = { children: ReactNode }

/**
 * A not-found page's second load (`lib/themed-rerender.ts`): its error stays inside the boundary,
 * so the shell is still rendered on the server. The page's own stylesheet comes as late as the
 * page, so the shell gets one here.
 */
export default function AfterShell({ children }: AfterShellProps) {
  // Render logic
  return (
    <>
      <PageStyles page="template:not_found" />
      <Suspense fallback={null}>{children}</Suspense>
    </>
  )
}
