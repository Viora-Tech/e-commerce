import { autopilotQuery } from '@spa/lib/growth-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import AutopilotPage from '@/components/growth/autopilot/autopilot-page'

/** Autopilot: the Next page's AutopilotPage, unchanged. */
export default function AutopilotRoutePage() {
  // Hooks
  const { data } = useSuspenseQuery(autopilotQuery())

  // Render logic
  return <AutopilotPage initial={data} />
}
