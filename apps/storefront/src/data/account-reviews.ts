/**
 * "Leave a review" on the account order page (Figma 1440:16068 phone sheet, 1440:16145 desktop
 * dialog): the button under each delivered item, the review sheet and its answers. Hindi in
 * `data/hi/account-reviews.ts`; pick the words with `accountReviewWords(locale)`.
 */

/** What each number of stars means, 1 to 5. */
const RATING_NAMES = ['', 'Poor', 'Fair', 'Okay', 'Good', 'Excellent']

export const accountReviewsContent = {
  leave: 'Leave a review',
  reviewed: 'You reviewed this',
  /** Read out with the stars of a review already written. */
  reviewedStars: (n: number) => `You gave it ${n} of 5 stars`,
  title: 'Leave a review',
  delivered: 'Delivered',
  /** "Black · Order #1029" */
  meta: (variant: string | null, order: number) =>
    variant ? `${variant} · Order #${order}` : `Order #${order}`,
  question: 'How was it?',
  questionHint: 'Tap a star. A few words help other shoppers choose.',
  rating: 'Your rating',
  star: (n: number) => `${n} ${n === 1 ? 'star' : 'stars'}`,
  ratingNames: RATING_NAMES,
  /** "4 of 5 · Good" under the stars. */
  ratingValue: (n: number) => `${n} of 5 · ${RATING_NAMES[n] ?? ''}`,
  ratingNone: 'No stars picked yet',
  reviewTitle: 'Title (optional)',
  reviewTitlePlaceholder: 'Sum it up in a few words',
  body: 'Your review',
  bodyPlaceholder: 'What did you like or not like?',
  name: 'Name shown with your review',
  nameHint: 'Shown as first name and last initial.',
  photos: 'Add photos (optional)',
  photosLeft: (n: number) => `Add photos (up to ${n} more)`,
  uploading: 'Adding photo…',
  removePhoto: 'Remove photo',
  cancel: 'Cancel',
  submit: 'Submit review',
  sending: 'Sending…',
  close: 'Close',
  thanksLive: 'Thanks! Your review is live',
  thanksHeld: 'Thanks! Your review shows once the shop approves it',
  done: 'Done',
  errors: {
    rating: 'Pick 1 to 5 stars.',
    body: 'Write a few words about it.',
    name: 'Add the name to show with your review.',
    title: 'Shorten the title.',
    photo: 'That photo could not be added. Try a JPG, PNG or WebP picture.',
    already: 'You have already reviewed this item.',
    not_bought: 'You can review items from your delivered orders only.',
    off: 'Reviews are not open in this shop right now.',
    limit: 'You have sent a lot of reviews today. Try again tomorrow.',
    busy: 'Too many tries. Wait a few minutes and try again.',
    signin: 'Sign in again to send your review.',
    generic: 'Your review could not be sent. Please try again.',
  },
}

export type AccountReviewsContent = typeof accountReviewsContent
