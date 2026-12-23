import CheckoutIcon, { type CheckoutIconName } from '@/components/checkout/checkout-icon'
import { CK_CARD } from '@/lib/checkout-classes'

type HelpContactRowProps = {
  href: string
  icon: CheckoutIconName
  title: string
  /** The number or address itself, then a short hint, joined with a dot. */
  value: string
  hint: string
  /** WhatsApp opens in a new tab and gets its green circle. */
  external?: boolean
}

/** One way to reach the shop (Figma "Contact · WhatsApp"): the whole card is the link. */
export default function HelpContactRow({
  href,
  icon,
  title,
  value,
  hint,
  external = false,
}: HelpContactRowProps) {
  // Render logic
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className={`${CK_CARD} flex min-h-11 items-center gap-3.5 p-4 text-ck-ink! no-underline outline-none touch-manipulation transition-[filter] duration-150 hover:brightness-110 focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none`}
    >
      <span
        className={`flex size-11 shrink-0 items-center justify-center rounded-full ${external ? 'bg-ck-success-soft text-ck-success' : 'bg-ck-canvas text-ck-ink'}`}
      >
        <CheckoutIcon name={icon} className={external ? 'size-5.5' : 'size-5'} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[0.9375rem] font-semibold leading-normal">{title}</span>
        <span className="text-[0.8125rem] leading-snug text-ck-muted wrap-anywhere">
          {value} · {hint}
        </span>
      </span>
      <CheckoutIcon name="chevron" className="size-4.5 shrink-0 -rotate-90 text-ck-muted" />
    </a>
  )
}
