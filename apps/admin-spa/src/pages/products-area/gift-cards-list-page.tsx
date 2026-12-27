import { giftCardsListQuery } from '@spa/lib/products-extras-queries'
import { useOpenedSearch } from '@spa/lib/use-opened-search'
import { useSuspenseQuery } from '@tanstack/react-query'
import GiftCardsPage from '@/app/(admin)/products/gift-cards/gift-cards-page'

/** Gift cards: the Next page's client component, unchanged, fed by the loader's first read. */
export default function GiftCardsListPage() {
  // Hooks
  const search = useOpenedSearch()
  const { data } = useSuspenseQuery(giftCardsListQuery(search))

  // Render logic
  return <GiftCardsPage initial={data} />
}
