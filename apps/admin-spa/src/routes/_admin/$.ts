import NotFoundPage from '@spa/pages/not-found-page'
import { createFileRoute } from '@tanstack/react-router'

/**
 * Any admin address no page matches: "Page not found" inside the shell, like the Next admin's
 * `(admin)/[...missing]` page. Every Next admin page now has its own route here.
 */
export const Route = createFileRoute('/_admin/$')({
  head: () => ({ meta: [{ title: 'Page not found' }] }),
  component: NotFoundPage,
})
