type RecapGlowProps = {
  /** `violet`: the deep violet light low behind a hero; `cyan`: the contact light under a photo. */
  kind: 'violet' | 'cyan'
  className?: string
}

const KINDS: Record<RecapGlowProps['kind'], string> = {
  violet:
    'bg-[radial-gradient(closest-side,rgba(123,44,245,0.55),rgba(95,36,188,0.41)_25%,rgba(67,27,130,0.28)_50%,transparent)]',
  cyan: 'rounded-[50%] bg-recap-cyan/45 blur-2xl',
}

/** A light behind a slide's hero, as the redesign frames' "Ellipse" and radial layers. */
export default function RecapGlow({ kind, className = '' }: RecapGlowProps) {
  return <div aria-hidden className={`pointer-events-none absolute ${KINDS[kind]} ${className}`} />
}
