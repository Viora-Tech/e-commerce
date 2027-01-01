import type { Metadata } from 'next'
import { returnsContent } from '@/data/returns'
import { appRouter, call, serverContext } from '@/lib/api'
import { parseListQuery, type SearchParams } from '@/lib/list-query'
import { RETURN_KIND_TABS, RETURN_LIST_FILTERS, returnListFilter } from '@/lib/return-filter'
import { parseRowsPerPage } from '@/lib/rows-per-page'
import ReturnsPage from '@/app/(admin)/orders/returns/returns-page'

export const metadata: Metadata = { title: returnsContent.title }

type Props = { searchParams: Promise<SearchParams> }

export default async function Page({ searchParams }: Props) {
  const params = await searchParams
  const query = parseListQuery(params, RETURN_LIST_FILTERS)
  const perPage = parseRowsPerPage(params.perPage)
  const context = await serverContext()
  const kind = RETURN_KIND_TABS.find((k) => k === params.kind) ?? null
  const [result, counts, aftercare] = await Promise.all([
    call(
      appRouter.returns.list,
      {
        page: query.page,
        perPage,
        search: query.query || undefined,
        ...returnListFilter(query.status),
        ...(kind ? { kind } : {}),
      },
      { context },
    ),
    call(appRouter.returns.counts, undefined, { context }),
    call(appRouter.aftercare.summary, undefined, { context }),
  ])
  return <ReturnsPage initial={{ query, kind, perPage, result, counts, aftercare }} />
}
