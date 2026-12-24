import NotMovedPage from '@spa/pages/not-moved-page'
import { createFileRoute } from '@tanstack/react-router'

/** Any admin page not moved yet: says so and links to it in the Next admin. */
export const Route = createFileRoute('/_admin/$')({
  component: NotMovedPage,
})
