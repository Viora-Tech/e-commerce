type ClaimDaySeparatorProps = { label: string }

/** "Today", "Yesterday" or "14 Dec" above that day's messages in a claim's chat. */
export default function ClaimDaySeparator({ label }: ClaimDaySeparatorProps) {
  // Render logic
  return (
    <li className="flex justify-center">
      <p className="rounded-full bg-ck-soft px-3 py-1 text-[0.75rem] font-medium text-ck-muted">
        {label}
      </p>
    </li>
  )
}
