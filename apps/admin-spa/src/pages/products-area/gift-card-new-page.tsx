import { giftCardTodayQuery } from '@spa/lib/products-extras-queries'
import { useSuspenseQuery } from '@tanstack/react-query'
import IssueGiftCardForm from '@/components/gift-cards/issue-gift-card-form'

/** Create gift card: the Next page's IssueGiftCardForm, unchanged. */
export default function GiftCardNewPage() {
  // Hooks
  const { data: today } = useSuspenseQuery(giftCardTodayQuery())

  // Render logic
  return <IssueGiftCardForm today={today} />
}
