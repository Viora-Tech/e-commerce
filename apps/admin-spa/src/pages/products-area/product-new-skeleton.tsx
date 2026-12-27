import ProductPageSkeleton from '@/components/products/product-page-skeleton'

/** "Add product" while its suggestions load: the new-product shape of the page skeleton. */
export default function ProductNewSkeleton() {
  // Render logic
  return <ProductPageSkeleton isNew />
}
