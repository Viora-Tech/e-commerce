import { definitionQuery, definitionsQuery } from '@spa/lib/content-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import DefinitionForm from '@/components/metaobjects/definition-form'
import NotFoundPage from '../not-found-page'

/** A content type's definition: the Next page's DefinitionForm, unchanged. */
export default function DefinitionEditPage() {
  // Hooks
  const { type } = useParams({ from: '/_admin/content/metaobjects/$type/definition/' })
  const { data: definition } = useSuspenseQuery(definitionQuery(type))
  const { data: definitions } = useSuspenseQuery(definitionsQuery())

  // Early returns
  if (!definition) return <NotFoundPage />

  // Render logic
  return (
    <DefinitionForm
      definition={definition}
      targets={definitions.map((d) => ({ id: d.id, name: d.name }))}
    />
  )
}
