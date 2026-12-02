'use client'

import { cn } from '@commerce/ui/lib/utils'
import { useId } from 'react'

export type DomainBannerTone = 'success' | 'attention' | 'danger'

type DomainStatusBannerProps = {
  tone: DomainBannerTone
  /** Read out by screen readers only: Shopify's band carries no visible text. */
  label: string
}

/** The band's gradient and the globe's ink per state, from the status tokens (light and dark). */
const TONE: Record<DomainBannerTone, string> = {
  success: 'from-success-border via-success-soft to-success-border text-success',
  attention: 'from-warning-border via-warning-soft to-warning-border text-warning',
  danger: 'from-danger-border via-danger-soft to-danger-border text-danger',
}

/** The badge's mark: a tick when connected, clock hands while waiting, "!" when it failed. */
const MARK: Record<DomainBannerTone, string> = {
  success: 'M150 78l7 7 13-14',
  attention: 'M160 68v12l8 5',
  danger: 'M160 67v13M160 89v.5',
}

/**
 * Shopify's domain status band: the card opens with an edge-to-edge illustration (no text), a
 * textured gradient with a big half globe rising from the bottom and a round status badge on
 * its crest. Green when connected, amber while waiting, red when something failed. It sits as
 * the first child of a padded card and pulls itself out to the card's edges and top radius.
 */
export default function DomainStatusBanner({ tone, label }: DomainStatusBannerProps) {
  // Hooks
  const id = useId()

  // Render logic
  const dots = `${id}-dots`
  const clip = `${id}-clip`

  return (
    <div
      role="img"
      aria-label={label}
      className={cn(
        '-mx-5 -mt-5 relative h-[10.5rem] overflow-hidden rounded-t-lg bg-linear-to-r',
        TONE[tone],
      )}
    >
      {/* Texture: a fine dot grid over the whole band. */}
      <svg aria-hidden="true" className="absolute inset-0 size-full" fill="none">
        <defs>
          <pattern id={dots} width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="currentColor" fillOpacity="0.14" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${dots})`} />
      </svg>
      {/* The globe: a half circle rising from the bottom edge, with the status badge on top. */}
      <svg
        aria-hidden="true"
        viewBox="0 0 320 168"
        className="-translate-x-1/2 absolute bottom-0 left-1/2 h-full"
        fill="none"
      >
        <defs>
          <clipPath id={clip}>
            <circle cx="160" cy="210" r="124" />
          </clipPath>
        </defs>
        <circle cx="160" cy="210" r="132" fill="currentColor" fillOpacity="0.06" />
        <circle cx="160" cy="210" r="124" className="fill-card" fillOpacity="0.7" />
        <circle cx="160" cy="210" r="124" fill="currentColor" fillOpacity="0.08" />
        <g clipPath={`url(#${clip})`} stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5">
          <ellipse cx="160" cy="210" rx="44" ry="124" />
          <ellipse cx="160" cy="210" rx="90" ry="124" />
          <path d="M160 86v124" />
          <ellipse cx="160" cy="210" rx="124" ry="38" />
          <ellipse cx="160" cy="210" rx="124" ry="84" />
        </g>
        <circle
          cx="160"
          cy="210"
          r="124"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1.5"
        />
        <circle cx="160" cy="78" r="27" className="fill-card" />
        <circle cx="160" cy="78" r="22" fill="currentColor" />
        <path
          d={MARK[tone]}
          className="stroke-card"
          strokeWidth="4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  )
}
