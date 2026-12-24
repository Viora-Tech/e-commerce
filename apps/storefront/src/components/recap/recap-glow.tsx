type RecapGlowProps = {
  /** `violet`: the soft purple light up top; `gold`: a warm spot; `low`: purple near the bottom. */
  kind: 'violet' | 'gold' | 'low'
  className?: string
}

const KINDS: Record<RecapGlowProps['kind'], string> = {
  violet:
    'bg-[radial-gradient(closest-side,rgba(155,111,224,0.55),rgba(155,111,224,0.18)_55%,transparent)]',
  gold: 'bg-[radial-gradient(closest-side,rgba(240,198,116,0.55),rgba(240,198,116,0.16)_55%,transparent)]',
  low: 'bg-[radial-gradient(closest-side,rgba(120,70,200,0.5),transparent)]',
}

/** A blurred light behind a slide's hero, as the Figma frames' "Light" layers. */
export default function RecapGlow({ kind, className = '' }: RecapGlowProps) {
  return <div aria-hidden className={`pointer-events-none absolute ${KINDS[kind]} ${className}`} />
}
