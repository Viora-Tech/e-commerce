type ClaimSendIconProps = { className?: string }

/** The paper plane on a claim chat's Send button, in the current text colour. */
export default function ClaimSendIcon({ className = 'size-5' }: ClaimSendIconProps) {
  // Render logic
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`inline-block! h-auto shrink-0 ${className}`}
    >
      <path d="M14.5 21.7a.5.5 0 0 0 .94-.03l6.5-19a.5.5 0 0 0-.63-.63l-19 6.5a.5.5 0 0 0-.03.94l7.93 3.18a2 2 0 0 1 1.11 1.11z" />
      <path d="M21.85 2.15 10.9 13.1" />
    </svg>
  )
}
