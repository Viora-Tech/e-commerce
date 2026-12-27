import { businessGstQuery } from '@spa/lib/settings-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import TaxesGstPage from '@/components/settings/taxes/taxes-gst-page'

/** Settings › GST & invoices: the Next page's TaxesGstPage, unchanged. */
export default function TaxesRoutePage() {
  // Hooks
  const { data: view } = useSuspenseQuery(businessGstQuery())

  // Render logic
  return <TaxesGstPage view={view} />
}
