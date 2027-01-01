type CampaignsIntroPictureProps = { label: string }

/**
 * The small picture on the empty Campaigns card, after Shopify's: a folder with a ring chart and
 * a few list lines, drawn with theme tokens so it follows light and dark.
 */
export default function CampaignsIntroPicture({ label }: CampaignsIntroPictureProps) {
  // Render logic
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox="0 0 128 104"
      className="h-24 w-32 shrink-0 text-chart-1"
    >
      <rect x="22" y="2" width="56" height="34" rx="4" className="fill-muted stroke-border" />
      <rect x="30" y="10" width="10" height="10" rx="1" className="fill-muted-foreground/40" />
      <rect x="44" y="12" width="26" height="3" rx="1.5" className="fill-muted-foreground/40" />
      <path
        d="M8 22a6 6 0 0 1 6-6h28l8 8h64a6 6 0 0 1 6 6v62a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6Z"
        className="fill-current opacity-90"
      />
      <circle cx="46" cy="60" r="17" fill="none" strokeWidth="7" className="stroke-background/40" />
      <circle
        cx="46"
        cy="60"
        r="17"
        fill="none"
        strokeWidth="7"
        strokeDasharray="60 107"
        strokeLinecap="round"
        transform="rotate(-90 46 60)"
        className="stroke-background"
      />
      <circle cx="78" cy="48" r="3" className="fill-background" />
      <rect x="86" y="46" width="22" height="4" rx="2" className="fill-background" />
      <circle cx="78" cy="62" r="3" className="fill-background" />
      <rect x="86" y="60" width="22" height="4" rx="2" className="fill-background" />
      <circle cx="78" cy="76" r="3" className="fill-background" />
      <rect x="86" y="74" width="16" height="4" rx="2" className="fill-background" />
    </svg>
  )
}
