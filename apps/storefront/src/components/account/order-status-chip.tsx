import type { OrderChipTone } from '@/lib/order-card-state'

type OrderStatusChipProps = {
  label: string
  tone: OrderChipTone
}

/** Filled, borderless, in the theme's own colours so it reads on light and dark shops. */
const TONES: Record<OrderChipTone, string> = {
  neutral: 'bg-ck-line text-ck-muted',
  brand: 'bg-ck-accent/25 text-ck-accent-lift',
  good: 'bg-ck-success/15 text-ck-success',
  bad: 'bg-ck-danger/15 text-ck-danger',
}

/** An order card's state chip (Figma 1435:15179): "In transit", "Delivered", "Cancelled". */
export default function OrderStatusChip({ label, tone }: OrderStatusChipProps) {
  // Render logic
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold leading-[1.125rem] ${TONES[tone]}`}
    >
      {label}
    </span>
  )
}
