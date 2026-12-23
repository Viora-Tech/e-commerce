import CheckoutIcon from '@/components/checkout/checkout-icon'
import type { FaqItem } from '@/lib/help-faq-filter'

type HelpFaqItemProps = {
  item: FaqItem
  /** Open when the page loads (the first question, as in the design). */
  defaultOpen: boolean
}

/**
 * One question (Figma "Store / Accordion item"): a native disclosure, so the keyboard, screen
 * readers and find-in-page work with no script, and `name` keeps one answer open at a time
 * where the browser supports it. Plus while closed, minus while open.
 */
export default function HelpFaqItem({ item, defaultOpen }: HelpFaqItemProps) {
  // Render logic
  return (
    <details
      name="help-faq"
      open={defaultOpen}
      className="group border-b border-ck-line last:border-b-0"
    >
      <summary className="-mx-2 flex min-h-11 cursor-pointer list-none items-center gap-3 rounded-ck px-2 py-4 outline-none touch-manipulation focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 text-[1rem] font-medium leading-normal text-ck-ink">
          {item.question}
        </span>
        <span aria-hidden="true" className="flex shrink-0 text-ck-muted group-open:hidden">
          <CheckoutIcon name="plus" className="size-4.5" />
        </span>
        <span aria-hidden="true" className="hidden shrink-0 text-ck-muted group-open:flex">
          <CheckoutIcon name="minus" className="size-4.5" />
        </span>
      </summary>
      <p className="whitespace-pre-line pb-4.5 text-[0.875rem] leading-normal text-ck-muted wrap-anywhere">
        {item.answer}
      </p>
    </details>
  )
}
