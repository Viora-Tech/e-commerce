import { headers } from 'next/headers'
import CartFrame from '@/components/cart/cart-frame'
import { requestCartDrawer } from '@/lib/cart-upsell-request'
import { MARKET_HEADERS } from '@/lib/markets'

type Params = { params: Promise<{ storeId: string }> }

/**
 * The Cart drawer app's drawer for a page with no React (`lib/cart-frame.ts`): the version this
 * shopper gets, exactly as the store layout picks it (`requestCartDrawer`), or none.
 */
export default async function CartFramePage({ params }: Params) {
  const { storeId } = await params
  const drawer = await requestCartDrawer(storeId)
  const prefix = (await headers()).get(MARKET_HEADERS.prefix) ?? ''
  return <CartFrame drawer={drawer} prefix={prefix} />
}
