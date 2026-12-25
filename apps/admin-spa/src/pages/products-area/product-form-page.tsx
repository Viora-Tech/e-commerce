import { isRecordId } from '@spa/lib/products-queries'
import { useParams } from '@tanstack/react-router'
import NotFoundPage from '../not-found-page'
import ProductFormLoaded from './product-form-loaded'

/**
 * Add product (no id) or a product's page. Another word in the id spot is not a product:
 * "Page not found", as the Next page shows for an id the API refuses.
 */
export default function ProductFormPage() {
  // Hooks
  const { id }: { id?: string } = useParams({ strict: false })

  // Early returns
  if (id !== undefined && !isRecordId(id)) return <NotFoundPage />

  // Render logic
  return <ProductFormLoaded id={id ?? null} />
}
