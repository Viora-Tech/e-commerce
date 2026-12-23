type ClaimStatusLineProps = { label: string; time: string; at: Date }

/** A claim's status change inside its chat: small, centred and muted between two thin lines. */
export default function ClaimStatusLine({ label, time, at }: ClaimStatusLineProps) {
  // Render logic
  return (
    <li className="flex items-center gap-3">
      <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-ck-line" />
      <p className="flex max-w-[85%] items-center gap-1.5 text-center text-[0.8125rem] font-medium text-ck-muted">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-ck-success" />
        <span>
          {label} · <time dateTime={at.toISOString()}>{time}</time>
        </span>
      </p>
      <span aria-hidden="true" className="h-px min-w-4 flex-1 bg-ck-line" />
    </li>
  )
}
