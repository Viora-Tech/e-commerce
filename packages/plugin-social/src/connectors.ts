/** SOURCE OF TRUTH: Social posting networks — WHAT: one connector entry per network (label, whether it publishes yet, what media it takes, caption limits, whether links are clickable) and the pure "can this post go to this network" rule / WHY: X and YouTube join as connectors next without touching posts, automations or the scheduler */
import type { SocialMessageCode } from './copy'
import type { SocialMedia, SocialNetwork } from './schema'

export type SocialConnector = {
  network: SocialNetwork
  label: string
  /** False until the network's publishing is built: its targets end "not connected yet". */
  publishes: boolean
  media: {
    images: boolean
    /** Accepted by the network; `videoPublishes` says whether our connector sends it yet. */
    video: boolean
    videoPublishes: boolean
    /** YouTube: a post goes there only when it carries a video. */
    videoRequired: boolean
  }
  /** Caption length and hashtag cap, including the link and hashtags the app adds. */
  caption: { chars: number; hashtags: number }
  /** Instagram links do not work in captions: it gets "Shop now: link in bio" instead. */
  clickableLinks: boolean
}

export const SOCIAL_CONNECTORS: Record<SocialNetwork, SocialConnector> = {
  instagram: {
    network: 'instagram',
    label: 'Instagram',
    publishes: true,
    // Reels from a video come later (plan, "Later" list).
    media: { images: true, video: true, videoPublishes: false, videoRequired: false },
    caption: { chars: 2200, hashtags: 30 },
    clickableLinks: false,
  },
  facebook: {
    network: 'facebook',
    label: 'Facebook',
    publishes: true,
    media: { images: true, video: true, videoPublishes: false, videoRequired: false },
    caption: { chars: 63_206, hashtags: 30 },
    clickableLinks: true,
  },
  x: {
    network: 'x',
    label: 'X',
    // Free by default: at its time the post waits for the merchant to tap Post on X (./x-intent).
    publishes: true,
    media: { images: true, video: true, videoPublishes: false, videoRequired: false },
    caption: { chars: 280, hashtags: 2 },
    clickableLinks: true,
  },
  youtube: {
    network: 'youtube',
    label: 'YouTube',
    publishes: false,
    media: { images: false, video: true, videoPublishes: false, videoRequired: true },
    caption: { chars: 5000, hashtags: 15 },
    clickableLinks: true,
  },
}

export const connectorFor = (network: SocialNetwork) => SOCIAL_CONNECTORS[network]

const isVideo = (m: Pick<SocialMedia, 'kind'>) => m.kind === 'video'

/** The media a network's connector can send now, in order. */
export function sendableMedia<T extends Pick<SocialMedia, 'kind'>>(
  network: SocialNetwork,
  media: readonly T[],
): T[] {
  const c = connectorFor(network).media
  return media.filter((m) => (isVideo(m) ? c.video && c.videoPublishes : c.images))
}

/**
 * Why a post with these media cannot go to `network`, or null when it can. Checked when a post
 * or automation picks its accounts (so YouTube is left out of a post with no video) and again
 * before publishing.
 */
export function networkBlocker(
  network: SocialNetwork,
  media: readonly Pick<SocialMedia, 'kind'>[],
): SocialMessageCode | null {
  const c = connectorFor(network)
  if (!c.publishes) return 'network_not_ready'
  const hasVideo = media.some(isVideo)
  if (c.media.videoRequired && !hasVideo) return 'needs_video'
  if (!sendableMedia(network, media).length) return hasVideo ? 'video_later' : 'no_image'
  return null
}
