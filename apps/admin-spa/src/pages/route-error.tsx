import type { ErrorComponentProps } from '@tanstack/react-router'
import { useEffect } from 'react'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'

/** A page that failed to load: the Next admin's error state with Try again. */
export default function RouteError({ error, reset }: ErrorComponentProps) {
  // Hooks
  // The cause goes to the console, as Next's error overlay and error tracking would show it.
  useEffect(() => console.error('[admin-spa] page failed', error), [error])

  // Render logic
  return (
    <PageBody>
      <PageState kind="error" onRetry={reset} />
    </PageBody>
  )
}
