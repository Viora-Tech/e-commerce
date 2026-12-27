import { createFileRoute, notFound } from '@tanstack/react-router'
import EditorPlayground from '@/app/(admin)/dev/editor/editor-playground'
import Pending from '@/app/(admin)/loading'
import Missing from '@/app/(admin)/not-found'

/** Development-only preview of the shared rich-text editor: not found in a production build. */
export const Route = createFileRoute('/_admin/dev/editor/')({
  beforeLoad: () => {
    if (import.meta.env.PROD) throw notFound()
  },
  head: () => ({ meta: [{ title: 'Editor playground' }] }),
  pendingComponent: Pending,
  notFoundComponent: Missing,
  component: EditorPlayground,
})
