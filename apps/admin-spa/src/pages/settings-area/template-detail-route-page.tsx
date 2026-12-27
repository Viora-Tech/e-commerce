import { documentTemplatesQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import TemplateEditor from '@/components/documents/template-editor'
import NotFoundPage from '../not-found-page'

/** One template's editor with its live preview. */
export default function TemplateDetailRoutePage() {
  // Hooks
  const { kind } = useParams({ from: '/_admin/settings/templates/$kind/' })
  const { data: view } = useSuspenseQuery(documentTemplatesQuery())

  // Helpers
  const template = view.templates.find((t) => t.kind === kind)

  // Early returns
  if (!template) return <NotFoundPage />

  // Render logic
  return <TemplateEditor key={kind} template={template} store={view.store} gstApp={view.gstApp} />
}
