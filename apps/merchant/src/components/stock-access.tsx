import { Lock } from 'lucide-react-native'
import { productsHi } from '@/data/hi/products'
import { productsCopy } from '@/data/products'
import type { StockFlow } from '@/hooks/use-stock-flow'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import EmptyCard from './empty-card'
import ErrorCard from './error-card'
import SkeletonRows from './skeleton-rows'

type StockAccessProps = { flow: StockFlow }

/** Before stock can be added: loading, or why this member or store cannot. Nothing once ready. */
export default function StockAccess({ flow }: StockAccessProps) {
  // Hooks
  const { addPage: copy } = useCopy(productsCopy, productsHi)

  // Early returns
  const { member, allowed, location } = flow
  if (member.isError || location.isError) {
    return (
      <ErrorCard
        message={errorMessage(member.error ?? location.error)}
        onRetry={() => (member.isError ? member.refetch() : location.refetch())}
      />
    )
  }
  if (member.isPending || (allowed && location.isPending)) return <SkeletonRows rows={2} />
  if (!allowed) return <EmptyCard icon={Lock} title={copy.noAccess} body={copy.noAccessBody} />
  if (!location.data) return <EmptyCard icon={Lock} title={copy.noLocation} />
  return null
}
