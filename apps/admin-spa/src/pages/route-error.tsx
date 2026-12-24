import type { ErrorComponentProps } from '@tanstack/react-router'
import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'

/** A page that failed to load: the Next admin's error state with Try again. */
export default function RouteError({ reset }: ErrorComponentProps) {
  // Render logic
  return (
    <PageBody>
      <PageState kind="error" onRetry={reset} />
    </PageBody>
  )
}
