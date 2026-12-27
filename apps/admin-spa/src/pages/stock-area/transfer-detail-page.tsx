import { transferQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import TransferForm from '@/components/transfers/transfer-form'
import NotFoundPage from '../not-found-page'

/** One transfer: the Next page's TransferForm, unchanged. */
export default function TransferDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/stock/transfers/$id/' })
  const { data } = useSuspenseQuery(transferQuery(id))

  // Early returns
  if (!data.transfer) return <NotFoundPage />

  // Render logic
  // Keyed on status so shipping or receiving remounts the form with fresh lines.
  return (
    <TransferForm key={data.transfer.status} transfer={data.transfer} locations={data.locations} />
  )
}
