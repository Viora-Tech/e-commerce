import { getCustomerOrder, listAddresses, loadReturnPolicy, warrantyState } from '@commerce/core'
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import WarrantyForm from '@/components/account/warranty-form'
import { formatAccountDate } from '@/data/account'
import { aftercareContent } from '@/data/aftercare'
import { storeTimeZone } from '@/lib/account'
import { requireCustomer } from '@/lib/customer-session'
import { inStore } from '@/lib/store-context'

type WarrantyPageProps = { params: Promise<{ storeId: string; number: string }> }

export const metadata: Metadata = { title: aftercareContent.claim.title }

/** "Warranty claim": an item of this order that stopped working while it is still covered. */
export default async function AccountWarrantyPage({ params }: WarrantyPageProps) {
  const { storeId, number } = await params
  const me = await requireCustomer(
    storeId,
    `/account/orders/${encodeURIComponent(number)}/warranty`,
  )
  const data = await inStore(storeId, async (tx) => {
    const ctx = { storeId, tx }
    const found = await getCustomerOrder(ctx, me.id, Number(number))
    if (!found) return null
    return {
      order: found,
      state: await warrantyState(ctx, found.id),
      saved: await listAddresses(ctx, me.id),
      proof: (await loadReturnPolicy(ctx)).warranty.proof,
      timeZone: await storeTimeZone(tx, storeId),
    }
  })
  if (!data?.state) notFound()
  const { order, state, timeZone } = data
  if (!state.open) redirect(`/account/orders/${order.number}`)

  return (
    <WarrantyForm
      orderNumber={order.number}
      fromOrder={state.startFrom === 'ordered'}
      original={order.address}
      saved={data.saved}
      proof={{ photos: data.proof.photos, video: data.proof.video }}
      lines={state.lines
        .filter((l) => l.covered && l.claimable > 0)
        .map((l) => ({
          id: l.id,
          title: [l.title, l.variantTitle === 'Default' ? null : l.variantTitle]
            .filter(Boolean)
            .join(' · '),
          imageUrl: l.imageUrl,
          covered: l.endsAt
            ? aftercareContent.claim.covered(formatAccountDate(l.endsAt, timeZone))
            : '',
          askSerial: l.askSerial,
        }))}
    />
  )
}
