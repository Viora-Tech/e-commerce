import { definitionsQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import DefinitionForm from '@/components/metaobjects/definition-form'

/** New content type from blank: the Next page's DefinitionForm, unchanged. */
export default function DefinitionNewPage() {
  // Hooks
  const { data } = useSuspenseQuery(definitionsQuery())

  // Render logic
  return (
    <DefinitionForm definition={null} targets={data.map((d) => ({ id: d.id, name: d.name }))} />
  )
}
