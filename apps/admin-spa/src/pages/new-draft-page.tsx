import { newDraftQuery } from '@spa/lib/drafts-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useSearch } from '@tanstack/react-router'
import DraftForm from '@/components/drafts/draft-form'

/** Create order: the Next page's DraftForm, unchanged. */
export default function NewDraftPage() {
  // Hooks
  const { customer } = useSearch({ from: '/_admin/orders/drafts/new' })
  const { data } = useSuspenseQuery(newDraftQuery(customer))

  // Render logic
  return <DraftForm draft={null} initial={data.initial} />
}
