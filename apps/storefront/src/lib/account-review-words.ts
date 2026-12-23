import { type AccountReviewsContent, accountReviewsContent } from '@/data/account-reviews'
import { accountReviewsContentHi } from '@/data/hi/account-reviews'

/** "Leave a review" words in the shopper's language: Hindi over English, key by key; English otherwise. */
export function accountReviewWords(locale: string | null | undefined): AccountReviewsContent {
  return locale === 'hi'
    ? { ...accountReviewsContent, ...accountReviewsContentHi }
    : accountReviewsContent
}

/** What the server says went wrong, as the sheet shows it; anything unknown reads as "try again". */
export type LeaveReviewError = keyof AccountReviewsContent['errors']
