import { FacebookLogo, InstagramLogo, XLogo, YoutubeLogo } from '@commerce/ui/icons'
import type { SocialNetwork } from './social-types'

type NetworkMarkProps = {
  network: SocialNetwork | null
  /** Pixels for the SVG's box (the icon set's `size` prop); 16 is 1rem. */
  size?: number
}

const MARKS = {
  instagram: InstagramLogo,
  facebook: FacebookLogo,
  x: XLogo,
  youtube: YoutubeLogo,
} as const

/** A network's brand mark; a disconnected account (no network) draws a grey dot. */
export default function NetworkMark({ network, size = 16 }: NetworkMarkProps) {
  // Early returns
  if (!network) return <span aria-hidden className="size-4 shrink-0 rounded-full bg-muted" />

  // Render logic
  const Mark = MARKS[network]

  return <Mark size={size} className="shrink-0" />
}
