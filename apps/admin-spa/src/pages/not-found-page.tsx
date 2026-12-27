import PageBody from '@/components/layout/page-body'
import PageState from '@/components/states/page-state'

/** "Page not found" in the page body (the Next admin's not-found.tsx). */
export default function NotFoundPage() {
  // Render logic
  return (
    <PageBody>
      <PageState kind="not-found" />
    </PageBody>
  )
}
