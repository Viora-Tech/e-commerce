type MethodMarkProps = {
  label: string
}

/** A small bordered mark for one way to pay ("UPI", "Cards"), like Shopify's payment icons. */
export default function MethodMark({ label }: MethodMarkProps) {
  // Render logic
  return (
    <span className="rounded-md border border-border bg-card px-1.5 py-0.5 text-caption font-medium text-foreground">
      {label}
    </span>
  )
}
