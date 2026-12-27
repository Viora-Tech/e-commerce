import { customersListQuery } from '@spa/lib/customers-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import CustomersPage from '@/app/(admin)/customers/customers-page'

/** Customers: the Next page's client component, unchanged, fed by the loader's first read. */
export default function CustomersListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(customersListQuery(search))

  // Render logic
  return <CustomersPage initial={data} />
}
