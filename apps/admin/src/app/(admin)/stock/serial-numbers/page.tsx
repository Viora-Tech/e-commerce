import type { Metadata } from 'next'
import { serialsContent } from '@/data/serials'
import { appRouter, call, serverContext } from '@/lib/api'
import type { SearchParams } from '@/lib/list-query'
import { parseSerialListQuery, serialListInput } from '@/lib/serial-list'
import SerialsPage from '@/app/(admin)/stock/serial-numbers/serials-page'

export const metadata: Metadata = { title: serialsContent.heading }

type Props = { searchParams: Promise<SearchParams> }

export default async function Page({ searchParams }: Props) {
  const input = serialListInput(parseSerialListQuery(await searchParams))
  const context = await serverContext()
  const [result, totals, products, locations] = await Promise.all([
    call(appRouter.serials.list, input, { context }),
    call(appRouter.serials.totals, undefined, { context }),
    call(appRouter.serials.listProducts, {}, { context }),
    call(appRouter.inventory.locations, undefined, { context }),
  ])

  return <SerialsPage initial={{ input, result, totals, products, locations }} />
}
