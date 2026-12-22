import { getCustomerOrder } from '@commerce/core'
import type { Metadata } from 'next'
import AccountFrame from '@/components/account/account-frame'
import ReturnsClosed from '@/components/returns/returns-closed'
import ReturnsFind from '@/components/returns/returns-find'
import ReturnsFlow from '@/components/returns/returns-flow'
import PageStyles from '@/components/theme/page-styles'
import { returnsPageContent as copy } from '@/data/returns-page'
import { currentCustomer } from '@/lib/customer-session'
import { storeNameFor } from '@/lib/loyalty-view'
import { pageShare } from '@/lib/page-share'
import { returnsCookieOrder } from '@/lib/returns-session'
import { loadReturnsView, returnsContact, returnsOpen } from '@/lib/returns-view'
import { marketCanonical } from '@/lib/seo'
import { inStore } from '@/lib/store-context'
import { orderNumberFrom } from '@/lib/track-order'

type ReturnsPageProps = {
  params: Promise<{ storeId: string }>
  searchParams: Promise<{ order?: string | string[] }>
}

export async function generateMetadata({ params }: ReturnsPageProps): Promise<Metadata> {
  const { storeId } = await params
  const siteName = await storeNameFor(storeId)
  return pageShare(storeId, {
    siteName,
    title: copy.metaTitle,
    description: copy.metaDescription(siteName),
    url: await marketCanonical('/returns'),
  })
}

/**
 * "Return or claim" (Figma 1414:163): a refund, exchange or warranty claim without an account.
 * The order opens with its number, its phone or email and an emailed code (a 30-minute cookie
 * for that one order); a signed-in shopper's own order opens from `?order=`. Reading cookies
 * keeps it a per-request, private page that no shared cache keeps.
 */
export default async function ReturnsPage({ params, searchParams }: ReturnsPageProps) {
  const { storeId } = await params
  const { order: asked } = await searchParams
  const [me, cookieOrder, open] = await Promise.all([
    currentCustomer(storeId),
    returnsCookieOrder('access', storeId),
    returnsOpen(storeId),
  ])
  const number = orderNumberFrom(String((Array.isArray(asked) ? asked[0] : asked) ?? ''))
  const own =
    me && number
      ? await inStore(storeId, (tx) => getCustomerOrder({ storeId, tx }, me.id, number))
      : null
  const orderId = own?.id ?? cookieOrder
  const view = open && orderId ? await loadReturnsView(storeId, orderId) : null
  const contact = open ? null : await returnsContact(storeId)
  // Claims closed for this customer: how to reach the shop, above whatever else they can ask for.
  const claimsContact = view?.claimsClosed ? await returnsContact(storeId) : null

  return (
    <AccountFrame storeId={storeId}>
      <PageStyles page="page:returns" />
      {contact ? (
        <ReturnsClosed whatsapp={contact.whatsapp} email={contact.email} />
      ) : view ? (
        <>
          {claimsContact ? (
            <ReturnsClosed
              whatsapp={claimsContact.whatsapp}
              email={claimsContact.email}
              title={copy.claimsClosed.title}
              body={copy.claimsClosed.body}
            />
          ) : null}
          <ReturnsFlow view={view} signedIn={Boolean(own)} />
        </>
      ) : (
        <ReturnsFind />
      )}
    </AccountFrame>
  )
}
