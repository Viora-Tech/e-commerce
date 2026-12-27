import { ManualReasonSchema } from '@commerce/core/inventory'
import { LayoutGrid } from '@commerce/ui/icons'
import { bulkEditIds } from '@spa/lib/products-queries'
import { useSearch } from '@tanstack/react-router'
import SectionEmpty from '@/components/layout/section-empty'
import { bulkEditContent } from '@/data/bulk-edit'
import { routes } from '@/lib/routes'
import ProductsBulkSheet from './products-bulk-sheet'

/** Products' bulk editor for `?ids=`; with no valid ids, the same empty state as Next. */
export default function ProductsBulkEditPage() {
  // Hooks
  const search = useSearch({ from: '/_admin/products/bulk-edit' })

  // Derived
  const ids = bulkEditIds(search.ids)

  // Early returns
  if (ids.length === 0) {
    const { heading, body, action } = bulkEditContent.empty
    return (
      <SectionEmpty
        heading={heading}
        body={body}
        action={{ label: action, href: routes.products.list() }}
        icon={LayoutGrid}
      />
    )
  }

  // Render logic
  /* Opened from Inventory's "Bulk edit": stock columns, with the page's reason for edits. */
  const reason = ManualReasonSchema.safeParse(search.reason)
  const stockFocus =
    search.focus === 'stock' ? { reason: reason.success ? reason.data : 'correction' } : undefined
  return <ProductsBulkSheet ids={ids} stockFocus={stockFocus} />
}
