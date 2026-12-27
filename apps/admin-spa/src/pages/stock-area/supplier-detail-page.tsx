import { supplierQuery } from '@spa/lib/stock-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import SupplierForm from '@/components/suppliers/supplier-form'
import NotFoundPage from '../not-found-page'

/** One supplier: the Next page's SupplierForm, unchanged. */
export default function SupplierDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/stock/suppliers/$id/' })
  const { data: supplier } = useSuspenseQuery(supplierQuery(id))

  // Early returns
  if (!supplier) return <NotFoundPage />

  // Render logic
  // Keyed on updatedAt so a refresh after saving remounts the form with fresh values.
  return <SupplierForm key={new Date(supplier.updatedAt).toISOString()} supplier={supplier} />
}
