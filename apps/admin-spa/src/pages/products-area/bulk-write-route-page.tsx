import { useOpenedSearch } from '@spa/lib/use-opened-search'
import BulkWritePage from '@/components/products/bulk-write/bulk-write-page'
import { parseBulkWriteParams } from '@/lib/bulk-write-params'

/** Products → Write with AI: the Next page's BulkWritePage, unchanged. */
export default function BulkWriteRoutePage() {
  // Hooks
  const { ids, jobId, fields, from } = parseBulkWriteParams(useOpenedSearch())

  // Render logic
  return (
    <BulkWritePage
      key={jobId ?? ids.join()}
      productIds={jobId ? null : ids}
      jobId={jobId}
      initialFields={fields.length ? fields : undefined}
      from={from}
    />
  )
}
