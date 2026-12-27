import { createFileRoute } from '@tanstack/react-router'
import Pending from '@/app/(admin)/customers/bulk-edit/loading'
import CustomersBulkLoader from '@/components/customers/bulk-edit/customers-bulk-loader'
import { customersBulkEditContent } from '@/data/customers-bulk-edit'

/** The bulk editor reads its own customers (the ids the list left in session storage). */
export const Route = createFileRoute('/_admin/customers/bulk-edit/')({
  head: () => ({ meta: [{ title: customersBulkEditContent.title }] }),
  pendingComponent: Pending,
  component: CustomersBulkLoader,
})
