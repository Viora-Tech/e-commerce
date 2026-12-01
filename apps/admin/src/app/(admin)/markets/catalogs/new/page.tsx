import type { Metadata } from 'next'
import CatalogForm from '@/components/catalogs/catalog-form'
import { serverContext } from '@/lib/api'
import { loadCatalogPage } from '../load'

export const metadata: Metadata = { title: 'New catalog' }

type Props = { searchParams: Promise<{ market?: string | string[] }> }

/** New catalog; `?market=<id>` (a market page's Catalogs ⊕) starts it on that market. */
export default async function Page({ searchParams }: Props) {
  const { market } = await searchParams
  const { markets, catalogs } = await loadCatalogPage(await serverContext())
  const start = markets.find((m) => m.id === market)?.id
  return <CatalogForm catalog={null} markets={markets} catalogs={catalogs} startMarketId={start} />
}
