import { automationsQuery } from '@spa/lib/growth-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import AutomationsPage from '@/components/growth/automations/automations-page'

/** Growth › Automations: the Next page's AutomationsPage, unchanged. */
export default function AutomationsRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(automationsQuery())

  // Render logic
  return <AutomationsPage automations={data.automations} />
}
