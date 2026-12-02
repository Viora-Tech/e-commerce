import { cn } from '@commerce/ui/lib/utils'

export type DomainBannerTone = 'success' | 'attention' | 'danger'

type DomainStatusBannerProps = {
  tone: DomainBannerTone
  title: string
  body: string
}

/** The banner's fill and ink per state, from the status tokens (light and dark). */
const TONE: Record<DomainBannerTone, string> = {
  success: 'bg-success-soft text-success',
  attention: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
}

/** The badge's mark: a tick when connected, clock hands while waiting, "!" when it failed. */
const MARK: Record<DomainBannerTone, string> = {
  success: 'M42 44.5l3 3 6-6',
  attention: 'M46.5 39.5v5l3.5 2',
  danger: 'M46.5 39v6.5M46.5 49.2v.1',
}

/**
 * Shopify's green status banner on a domain page, drawn as an inline globe with a status badge
 * in our tokens: green when connected, amber while waiting, red when something failed.
 */
export default function DomainStatusBanner({ tone, title, body }: DomainStatusBannerProps) {
  // Render logic
  return (
    <div className={cn('flex items-center gap-4 rounded-md p-4', TONE[tone])}>
      <svg viewBox="0 0 64 64" aria-hidden="true" className="size-16 shrink-0" fill="none">
        <circle cx="28" cy="30" r="20" fill="currentColor" fillOpacity="0.12" />
        <circle cx="28" cy="30" r="20" stroke="currentColor" strokeWidth="2" />
        <ellipse cx="28" cy="30" rx="8.5" ry="20" stroke="currentColor" strokeWidth="2" />
        <path
          d="M8 30h40M11 20h34M11 40h34"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <circle cx="46.5" cy="44.5" r="11" className="fill-card" />
        <circle cx="46.5" cy="44.5" r="9" fill="currentColor" />
        <path
          d={MARK[tone]}
          className="stroke-card"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-card-title text-ink-strong">{title}</p>
        <p className="text-body text-muted-foreground">{body}</p>
      </div>
    </div>
  )
}
