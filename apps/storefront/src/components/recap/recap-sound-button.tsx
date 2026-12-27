type RecapSoundButtonProps = {
  on: boolean
  label: string
  onToggle: () => void
}

/** The speaker toggle top right (Figma 8): muted by default; the player keeps the choice. */
export default function RecapSoundButton({ on, label, onToggle }: RecapSoundButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onToggle}
      className="grid size-11 place-items-center text-recap-text touch-manipulation focus-visible:outline-2 focus-visible:outline-recap-lilac"
    >
      <svg
        viewBox="0 0 20 20"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        aria-hidden
      >
        <path d="M3.5 7.5h2.5l4-3.5v12l-4-3.5H3.5z" strokeLinejoin="round" />
        {on ? (
          <>
            <path d="M13 7.5a3.5 3.5 0 0 1 0 5" strokeLinecap="round" />
            <path d="M15 5.5a6.5 6.5 0 0 1 0 9" strokeLinecap="round" />
          </>
        ) : (
          <path d="M13.5 8l4 4m0-4l-4 4" strokeLinecap="round" />
        )}
      </svg>
    </button>
  )
}
