import { isRecordId } from '@spa/lib/products-queries'
import { useParams } from '@tanstack/react-router'
import NotMovedPage from '../not-moved-page'
import ProductFormLoaded from './product-form-loaded'

/**
 * Add product (no id) or a product's page. Another word in the id spot (gift-cards,
 * preorders, bulk-write) is a Products page that has not moved yet.
 */
export default function ProductFormPage() {
  // Hooks
  const { id }: { id?: string } = useParams({ strict: false })

  // Early returns
  if (id !== undefined && !isRecordId(id)) return <NotMovedPage />

  // Render logic
  return <ProductFormLoaded id={id ?? null} />
}
