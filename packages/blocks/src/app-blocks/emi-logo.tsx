type EmiLogoProps = {
  /** The logo file; null draws the name in a plain tile. */
  src: string | null
  /** A wordmark rather than a square mark: a wider tile. */
  wide?: boolean | undefined
  /** The bank or lender, for the name tile (the logo itself is decoration beside the name). */
  name: string
  size?: 'xs' | 'sm' | 'md' | undefined
}

/** The first letters of a name for its tile ("Karur Vysya Bank" → "KV"). */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w) && !/^(bank|of|the|and|&)$/i.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('')
}

/**
 * A bank's or lender's logo on a white rounded tile (Figma "Bank tile"), the same on light and
 * dark pages. Banks without a logo show their initials instead.
 */
export default function EmiLogo({ src, wide = false, name, size = 'md' }: EmiLogoProps) {
  // Render logic
  const className = `emi-logo emi-logo--${size}${wide ? ' emi-logo--wide' : ''}`

  return (
    <span className={className} aria-hidden="true">
      {src ? (
        <img src={src} alt="" loading="lazy" decoding="async" />
      ) : (
        <span className="emi-logo__name">{initials(name)}</span>
      )}
    </span>
  )
}
