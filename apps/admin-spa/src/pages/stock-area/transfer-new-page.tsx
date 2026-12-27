import { locationsQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import TransferForm from '@/components/transfers/transfer-form'

/** New transfer: the Next page's TransferForm with the store's locations. */
export default function TransferNewPage() {
  // Hooks
  const { data: locations } = useSuspenseQuery(locationsQuery())

  // Render logic
  return <TransferForm transfer={null} locations={locations} />
}
