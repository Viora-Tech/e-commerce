/** SOURCE OF TRUTH: Social posting product links — WHAT: the storefront product URL with the app's UTM tags / WHY: the store's own analytics (visits) can count clicks per post and per network */
import type { SocialNetwork } from './schema'

export const SOCIAL_UTM_CAMPAIGN = 'koomerce_social'

export function socialProductLink(input: {
  storefrontUrl: string
  handle: string
  network: SocialNetwork
  postId: string
  utm: boolean
}): string {
  const url = new URL(`/products/${encodeURIComponent(input.handle)}`, input.storefrontUrl)
  if (input.utm) {
    url.searchParams.set('utm_source', input.network)
    url.searchParams.set('utm_medium', 'social')
    url.searchParams.set('utm_campaign', SOCIAL_UTM_CAMPAIGN)
    url.searchParams.set('utm_content', input.postId)
  }
  return url.toString()
}
