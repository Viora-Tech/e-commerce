import { draftDetailQuery } from '@spa/lib/orders-area-queries'
import NotFoundPage from '@spa/pages/not-found-page'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CheckoutDraftView from '@/components/drafts/checkout-draft-view'
import DraftForm from '@/components/drafts/draft-form'
import MarkDraftSeen from '@/components/drafts/mark-draft-seen'

/** One draft: a shopper's checkout draft read-only, a staff draft in the editor. */
export default function DraftDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/orders/drafts/$id' })
  const { data } = useSuspenseQuery(draftDetailQuery(id))

  // Early returns
  if (!data.draft) return <NotFoundPage />

  // Render logic
  return (
    <>
      <MarkDraftSeen id={id} />
      {data.draft.draftSource === 'checkout' ? (
        <CheckoutDraftView draft={data.draft} />
      ) : (
        <DraftForm key={id} draft={data.draft} invoiceSent={data.invoiceSent} />
      )}
    </>
  )
}
