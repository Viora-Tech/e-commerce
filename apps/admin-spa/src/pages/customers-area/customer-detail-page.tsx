import { customerDetailQuery } from '@spa/lib/customers-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import CustomerView from '@/components/customers/customer-view'
import NotFoundPage from '../not-found-page'

/** One customer: the Next page's CustomerView, unchanged; `?edit=1` opens the editor. */
export default function CustomerDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/customers/$id/' })
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(customerDetailQuery(id))

  // Early returns
  if (!data.customer) return <NotFoundPage />

  // Render logic
  return (
    <CustomerView
      key={data.customer.id}
      customer={data.customer}
      appCards={data.appCards}
      startEditing={search.edit === '1'}
    />
  )
}
