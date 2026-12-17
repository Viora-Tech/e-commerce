import type { BlocksBrowseView, BlocksCartView } from '../../types'

/**
 * When an Empty state group shows: nothing to list or an empty cart (blank, as every one saved
 * before this setting); nothing found with no filter picked; filters that leave nothing; a search
 * page before any words; or the other way round, while there is a listing to look through.
 */
export type EmptyWhen = 'nothing' | 'filtered' | 'start' | 'results'

/** Whether it shows; null where the page has neither a listing nor a cart. Pure. */
export function emptyShows(
  when: EmptyWhen | undefined,
  listing: BlocksBrowseView | undefined,
  cart: BlocksCartView | undefined,
): boolean | null {
  if (!listing) return cart ? !when && cart.lines.length === 0 : null
  const none = listing.total === 0
  const picked = listing.active.length > 0
  const start = listing.kind === 'search' && !listing.q
  switch (when) {
    case 'start':
      return start
    case 'nothing':
      return none && !picked && !start
    case 'filtered':
      return none && picked
    case 'results':
      return !none || picked
    default:
      return none
  }
}
