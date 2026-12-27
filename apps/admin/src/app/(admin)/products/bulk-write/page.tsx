import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import BulkWritePage from '@/components/products/bulk-write/bulk-write-page'
import { assistantContent } from '@/data/assistant'
import { appRouter, call, serverContext } from '@/lib/api'
import { parseBulkWriteParams } from '@/lib/bulk-write-params'
import type { SearchParams } from '@/lib/list-query'
import { routes } from '@/lib/routes'

export const metadata: Metadata = { title: assistantContent.bulk.title }

type Props = { searchParams: Promise<SearchParams> }

/** Products → Write with AI: `?ids=` starts a run for those products, `?job=` reopens a run. */
export default async function Page({ searchParams }: Props) {
  const { ids, jobId, fields, from } = parseBulkWriteParams(await searchParams)

  const context = await serverContext()
  const ai = await call(appRouter.ai.status, undefined, { context }).catch(() => null)
  if (!ai?.bulkWriter || (!jobId && ids.length === 0)) redirect(routes.products.list())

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
