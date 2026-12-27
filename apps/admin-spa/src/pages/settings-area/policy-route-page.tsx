import { isPolicyType } from '@commerce/core/policies'
import { shellQuery } from '@spa/lib/shell-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import PolicyEditor from '@/components/settings/policy-editor'
import NotFoundPage from '../not-found-page'

/** Settings › Policies › one policy; `?template=1` starts it from the template. */
export default function PolicyRoutePage() {
  // Hooks
  const { type } = useParams({ from: '/_admin/settings/policies/$type/' })
  const { template } = useOpenedSearch()
  const { data: shell } = useSuspenseQuery(shellQuery())

  // Early returns
  if (!isPolicyType(type)) return <NotFoundPage />

  // Render logic
  return (
    <PolicyEditor
      key={type}
      type={type}
      startFromTemplate={template === '1'}
      storefrontOrigin={shell.storefrontUrl}
    />
  )
}
