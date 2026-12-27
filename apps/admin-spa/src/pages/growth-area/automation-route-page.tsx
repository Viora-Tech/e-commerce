import { automationQuery } from '@spa/lib/growth-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import AutomationEditor from '@/components/growth/automations/automation-editor'
import NotFoundPage from '../not-found-page'

/** One automation: the Next page's AutomationEditor, unchanged. */
export default function AutomationRoutePage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/growth/automations/$id/' })
  const { data } = useSuspenseQuery(automationQuery(id))

  // Early returns
  if (!data.automation || !data.setup) return <NotFoundPage />

  // Render logic
  return (
    <AutomationEditor
      key={data.automation.updatedAt.toString()}
      automation={data.automation}
      storeName={data.setup.storeName}
      storefrontUrl={data.setup.storefrontUrl}
    />
  )
}
