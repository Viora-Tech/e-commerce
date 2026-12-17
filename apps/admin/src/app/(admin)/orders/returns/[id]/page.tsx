import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import ExchangeView from '@/components/returns/exchange-view'
import ReturnView from '@/components/returns/return-view'
import WarrantyView from '@/components/returns/warranty-view'
import { appRouter, call, serverContext } from '@/lib/api'
import { orNoStoreOrMissing } from '@/lib/store-guard'

type Params = { params: Promise<{ id: string }> }

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { id } = await params
  const context = await serverContext()
  const found = await call(appRouter.returns.get, { id }, { context }).catch(() => null)
  const what =
    found?.kind === 'exchange'
      ? 'Exchange'
      : found?.kind === 'warranty'
        ? 'Warranty claim'
        : 'Return'
  return { title: found ? `${what} ${found.label}` : what }
}

export default async function ReturnPage({ params }: Params) {
  const { id } = await params
  const context = await serverContext()
  const detail = await call(appRouter.returns.get, { id }, { context }).catch(
    orNoStoreOrMissing(undefined),
  )
  if (detail === undefined) redirect('/select-store')
  if (!detail) notFound()
  // An ordinary return or RTO never loads the extra exchange and warranty facts.
  const more =
    detail.kind === 'exchange' || detail.kind === 'warranty'
      ? await call(appRouter.aftercare.get, { id }, { context })
      : null
  if (more?.exchange) return <ExchangeView detail={detail} more={more} exchange={more.exchange} />
  if (more?.warranty) return <WarrantyView detail={detail} more={more} warranty={more.warranty} />
  return <ReturnView detail={detail} />
}
