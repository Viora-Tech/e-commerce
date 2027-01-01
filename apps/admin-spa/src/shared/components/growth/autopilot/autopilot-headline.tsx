type AutopilotHeadlineProps = {
  /** The line, with the words between ** drawn bold. */
  text: string
}

/** Shopify's large Autopilot status line, a few words in bold. */
export default function AutopilotHeadline({ text }: AutopilotHeadlineProps) {
  // Render logic
  const parts = text.split('**')

  return (
    <p className="text-balance text-page-title font-normal text-foreground">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts never reorder
          <strong key={i} className="font-semibold">
            {part}
          </strong>
        ) : (
          part
        ),
      )}
    </p>
  )
}
