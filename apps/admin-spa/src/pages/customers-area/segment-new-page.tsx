import { newSegmentStart } from '@spa/lib/customers-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import SegmentForm from '@/components/customers/segment-form'

/** New segment, started from `?rules=` and `?name=` when "Save as segment" or a template sent them. */
export default function SegmentNewPage() {
  // Hooks
  const search = useOpenedSearch()

  // Render logic
  const start = newSegmentStart(search)
  return <SegmentForm initialName={start.initialName} initialRules={start.initialRules} />
}
