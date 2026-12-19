import type { Metadata } from 'next'
import CreateClaimPage from '@/components/returns/create-claim-page'
import { createClaimContent } from '@/data/warranty-claims'

export const metadata: Metadata = { title: createClaimContent.title }

type Props = { searchParams: Promise<{ order?: string; variant?: string; serial?: string }> }

/* A unit's own page (Stock, Serial numbers) opens this on its order, with the serial filled in. */
export default async function Page({ searchParams }: Props) {
  const { order, variant, serial } = await searchParams
  return (
    <CreateClaimPage
      start={order ? { orderId: order, variantId: variant ?? null, serial: serial ?? '' } : null}
    />
  )
}
