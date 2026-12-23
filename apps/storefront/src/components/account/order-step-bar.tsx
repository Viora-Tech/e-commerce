import CheckoutIcon, { type CheckoutIconName } from '@/components/checkout/checkout-icon'
import { accountOrdersContent } from '@/data/account-orders'
import { ORDER_STEPS, type OrderProgress, type OrderStep } from '@/lib/order-steps'

type OrderStepBarProps = {
  progress: OrderProgress
}

const copy = accountOrdersContent

const ICONS: Record<OrderStep, CheckoutIconName> = {
  packed: 'package',
  shipped: 'truck',
  outForDelivery: 'pin',
  delivered: 'packageCheck',
}

/**
 * The four steps on top of the tracking card (Figma 1438:15643): Packed, Shipped, Out for
 * delivery, Delivered. Reached steps and the line between them are in the shop's accent, the
 * current one with a soft ring and a bold label; the rest sit on the page colour with a hairline.
 * A cancelled order shows one red line instead, a parcel coming back one orange line.
 */
export default function OrderStepBar({ progress }: OrderStepBarProps) {
  // Early returns
  if (progress.kind === 'cancelled') {
    return (
      <p className="flex items-center gap-2 text-[0.9375rem] font-medium text-ck-danger">
        <CheckoutIcon name="alert" className="size-4" />
        {copy.cancelledLine}
      </p>
    )
  }
  if (progress.kind === 'returning') {
    return (
      <p className="flex items-center gap-2 text-[0.9375rem] font-medium text-ck-warn">
        <CheckoutIcon name="refresh" className="size-4" />
        {copy.returningLine}
      </p>
    )
  }

  // Render logic
  const { reached } = progress
  return (
    <ol aria-label={copy.steps.label} className="flex items-start">
      {ORDER_STEPS.map((step, i) => {
        const done = i <= reached
        const current = i === reached
        return (
          <li
            key={step}
            aria-current={current ? 'step' : undefined}
            className="flex min-w-0 flex-1 flex-col items-center gap-2"
          >
            <span className="flex w-full items-center">
              <span
                className={`h-0.5 flex-1 ${i === 0 ? 'opacity-0' : done ? 'bg-ck-accent' : 'bg-ck-line'}`}
              />
              <span
                className={`grid size-10 shrink-0 place-items-center rounded-full sm:size-11 ${done ? 'bg-ck-accent text-ck-accent-ink' : 'border border-ck-line bg-ck-bg text-ck-muted'} ${current ? '[box-shadow:0_0_0_4px_color-mix(in_oklab,var(--ck-accent)_35%,transparent)]' : ''}`}
              >
                <CheckoutIcon name={ICONS[step]} className="size-5" />
              </span>
              <span
                className={`h-0.5 flex-1 ${i === ORDER_STEPS.length - 1 ? 'opacity-0' : i < reached ? 'bg-ck-accent' : 'bg-ck-line'}`}
              />
            </span>
            <span
              className={`px-1 text-center text-[0.8125rem] leading-tight ${current ? 'font-semibold text-ck-ink' : done ? 'font-medium text-ck-ink' : 'text-ck-muted'}`}
            >
              {copy.steps[step]}
              {current ? <span className="sr-only"> ({copy.steps.current})</span> : null}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
