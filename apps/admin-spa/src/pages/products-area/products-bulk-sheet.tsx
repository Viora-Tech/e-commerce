import type { ManualReason } from '@commerce/core/inventory'
import { bulkEditSheetQuery } from '@spa/lib/products-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import BulkEditor from '@/components/products/bulk-edit/bulk-editor'

type ProductsBulkSheetProps = {
  ids: string[]
  stockFocus: { reason: ManualReason } | undefined
}

/** The Next page's BulkEditor, unchanged, fed by the loader's `products.bulkEditSheet` read. */
export default function ProductsBulkSheet({ ids, stockFocus }: ProductsBulkSheetProps) {
  // Hooks
  const { data: sheet } = useSuspenseQuery(bulkEditSheetQuery(ids))

  // Render logic
  return <BulkEditor sheet={sheet} productIds={ids} stockFocus={stockFocus} />
}
