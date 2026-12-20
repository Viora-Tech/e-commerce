import { useLocalSearchParams } from 'expo-router'
import { Lock, ShoppingCart } from 'lucide-react-native'
import { useState } from 'react'
import DraftGoneCard from '@/components/draft-gone-card'
import EmptyCard from '@/components/empty-card'
import ErrorCard from '@/components/error-card'
import NewOrderForm from '@/components/new-order-form'
import PageHeader from '@/components/page-header'
import Screen from '@/components/screen'
import SkeletonRows from '@/components/skeleton-rows'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { newOrderHi } from '@/data/hi/new-order'
import { newOrderCopy } from '@/data/new-order'
import { useDraft } from '@/hooks/use-draft'
import { useCan, useMember } from '@/hooks/use-member'
import { errorMessage } from '@/lib/auth-api'
import { openAdmin } from '@/lib/contact'
import { useCopy } from '@/lib/copy'
import type { DraftDetail } from '@/lib/draft-types'

/** New order, or a draft to go on with (`/new-order?id=`). */
export default function NewOrderScreen() {
  // Hooks
  const copy = useCopy(newOrderCopy, newOrderHi)
  const common = useCopy(commonCopy, commonHi)
  const { id } = useLocalSearchParams<{ id?: string }>()
  const member = useMember()
  const can = useCan()
  const draft = useDraft(id ?? null)
  // The form starts from the first read and is then the member's: a later read never replaces it.
  const [start, setStart] = useState<DraftDetail | null>(null)
  if (!start && draft.isSuccess && !draft.isFetching && draft.data) setStart(draft.data)

  // Render logic
  const mayMake = can('drafts.write') && can('products.read')
  const fromCheckout = start?.draftSource === 'checkout'
  if (member.data && mayMake && !fromCheckout && (!id || start)) {
    return <NewOrderForm draft={start} />
  }
  const loading = member.isPending || (mayMake && draft.isFetching)
  const failed = member.isError ? member : draft.isError ? draft : null

  return (
    <Screen header={<PageHeader back closes title={copy.title} />} withTabBar={false}>
      {failed ? (
        <ErrorCard message={errorMessage(failed.error)} onRetry={() => failed.refetch()} />
      ) : loading ? (
        <SkeletonRows rows={3} />
      ) : !mayMake ? (
        <EmptyCard icon={Lock} title={copy.noAccess} />
      ) : fromCheckout ? (
        <EmptyCard
          icon={ShoppingCart}
          title={copy.gone.checkoutTitle}
          body={copy.gone.checkoutBody}
          action={{
            label: common.openBrowser,
            onPress: () => void openAdmin(`/orders/drafts/${id}`, common.noBrowser),
          }}
        />
      ) : id ? (
        <DraftGoneCard id={id} />
      ) : null}
    </Screen>
  )
}
