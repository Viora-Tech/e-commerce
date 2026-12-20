import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { cache } from 'react'
import ContractReader from '@/components/contract/contract-reader'
import { contractCopy } from '@/lib/contract-copy'
import { readContract } from '@/lib/contract-view'
import { MARKET_HEADERS } from '@/lib/markets'
import { clientIp, rateLimited } from '@/lib/rate-limit'

type Props = { params: Promise<{ storeId: string; token: string }> }

const READ_RULE = { limit: 120, windowMs: 10 * 60_000 }

/** One read per request: the tab title and the page share it. Null too for a flood of tries. */
const load = cache(async (storeId: string, token: string) => {
  const ip = clientIp(await headers())
  if (!(await rateLimited('contract-read:ip', `${storeId}:${ip}`, READ_RULE)).ok) return null
  return readContract(storeId, token)
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { storeId, token } = await params
  const contract = await load(storeId, token)
  const copy = contractCopy((await headers()).get(MARKET_HEADERS.locale))
  return { title: contract?.name ?? copy.notFound.title }
}

/**
 * A company reads and signs a contract here, with nothing but the link. An unknown, expired,
 * cancelled or replaced link, and a store that does not use contracts, all answer 404.
 */
export default async function ContractSignPage({ params }: Props) {
  const { storeId, token } = await params
  const contract = await load(storeId, token)
  if (!contract) notFound()
  return (
    <ContractReader
      token={token}
      contract={contract}
      locale={(await headers()).get(MARKET_HEADERS.locale) ?? 'en'}
    />
  )
}
