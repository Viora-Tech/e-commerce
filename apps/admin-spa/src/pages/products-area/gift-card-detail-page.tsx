import { giftCardQuery } from '@spa/lib/products-extras-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import GiftCardDetail from '@/components/gift-cards/gift-card-detail'
import NotFoundPage from '../not-found-page'

/** One gift card: the Next page's GiftCardDetail, unchanged. */
export default function GiftCardDetailPage() {
  // Hooks
  const { id } = useParams({ from: '/_admin/products/gift-cards/$id/' })
  const { data: card } = useSuspenseQuery(giftCardQuery(id))

  // Early returns
  if (!card) return <NotFoundPage />

  // Render logic
  return <GiftCardDetail initial={card} />
}
