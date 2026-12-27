type RecapGlowProps = { className?: string }

/** The soft violet light behind the product photo on "Your pick" (Figma 8 "03 Your pick"). */
export default function RecapGlow({ className = '' }: RecapGlowProps) {
  return (
    <div
      aria-hidden
      className={`pointer-events-none absolute bg-[radial-gradient(closest-side,rgba(123,44,245,0.55),rgba(123,44,245,0.22)_45%,rgba(123,44,245,0.06)_75%,transparent)] ${className}`}
    />
  )
}
