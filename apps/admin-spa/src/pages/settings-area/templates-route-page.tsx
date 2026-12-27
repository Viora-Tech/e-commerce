import { documentTemplatesQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import TemplatesList from '@/components/documents/templates-list'

/** Settings › Printed documents: the packing slip, pick list and invoice templates. */
export default function TemplatesRoutePage() {
  // Hooks
  const { data: view } = useSuspenseQuery(documentTemplatesQuery())

  // Render logic
  return <TemplatesList templates={view.templates} gstApp={view.gstApp} />
}
