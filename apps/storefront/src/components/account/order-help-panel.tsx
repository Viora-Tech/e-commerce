import Link from 'next/link'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { aftercareContent } from '@/data/aftercare'
import { ACCOUNT_CARD, ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { CK_BUTTON_PRIMARY, CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'
import type { OrderHelpBlock } from '@/lib/order-help'
import SelfServiceAction from './self-service-action'

type OrderHelpPanelProps = {
  /** From `orderHelpBlocks`: only the options the shop has on. */
  blocks: OrderHelpBlock[]
  /** For Cancel and Change address: the order, and the guest's view token (null signed in). */
  orderNumber?: number
  viewToken?: string | null
  /** Where the parcel goes now; Change address starts from it. */
  current?: React.ComponentProps<typeof SelfServiceAction>['current']
}

const copy = aftercareContent.help

const ICONS = {
  return: 'back',
  exchange: 'refresh',
  warranty: 'shield',
  cancel: 'trash',
  address: 'pin',
} as const

const BADGE =
  'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[0.75rem] font-semibold leading-5'

/**
 * The order page's actions column, after Fuaark's: one block per option, each with its icon,
 * title, an Available / Unavailable badge, the reason in one line and a full-width button that is
 * dark when it can be used and greyed out when it cannot.
 */
export default function OrderHelpPanel({
  blocks,
  orderNumber = 0,
  viewToken = null,
  current = null,
}: OrderHelpPanelProps) {
  // Nothing can be used yet (say, not delivered): one quiet line per option, no greyed boxes.
  const nothingYet = blocks.every((b) => !b.available && !b.action)

  // Render logic
  const other = (
    <p className="text-[0.8125rem] text-ck-muted">
      {copy.other}{' '}
      <Link
        href="/help?tab=contact"
        className="font-medium text-ck-ink! underline underline-offset-4 outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]"
      >
        {copy.contact}
      </Link>
    </p>
  )
  if (nothingYet) {
    return (
      <section className={ACCOUNT_CARD} aria-labelledby="order-help">
        <h2 id="order-help" className={ACCOUNT_CARD_TITLE}>
          {copy.title}
        </h2>
        <ul className="flex flex-col gap-2">
          {blocks.map((b) => (
            <li key={b.id} className="flex items-center gap-3 text-[0.875rem] text-ck-muted">
              <CheckoutIcon name={ICONS[b.id]} className="size-4 shrink-0" />
              <span>
                <span className="font-medium text-ck-ink">{b.title}</span> · {b.reason}
              </span>
            </li>
          ))}
        </ul>
        {other}
      </section>
    )
  }
  return (
    <section className={ACCOUNT_CARD} aria-labelledby="order-help">
      <h2 id="order-help" className={ACCOUNT_CARD_TITLE}>
        {copy.title}
      </h2>
      <ul className="flex flex-col gap-3">
        {blocks.map((b) => (
          <li
            key={b.id}
            className="flex flex-col gap-3 rounded-ck border border-ck-line bg-ck-soft/40 p-4"
          >
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-ck border border-ck-line bg-ck-field text-ck-ink">
                <CheckoutIcon name={ICONS[b.id]} className="size-4" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <h3 className="font-ck! text-[0.9375rem]! leading-snug! font-semibold! text-ck-ink! normal-case! tracking-normal! opacity-100! translate-none!">
                    {b.title}
                  </h3>
                  <span
                    className={`${BADGE} ${
                      b.available
                        ? 'bg-ck-success-soft text-ck-success'
                        : 'bg-ck-line text-ck-muted'
                    }`}
                  >
                    {b.available ? copy.available : copy.unavailable}
                  </span>
                </div>
                <p className="text-[0.8125rem] leading-snug text-ck-muted">{b.reason}</p>
              </div>
            </div>
            {b.action ? (
              <SelfServiceAction
                kind={b.action.kind}
                mode={b.action.mode}
                orderNumber={orderNumber}
                viewToken={viewToken}
                current={current}
              />
            ) : b.available ? (
              <Link href={b.href} className={`${CK_BUTTON_PRIMARY} h-11! no-underline`}>
                {b.button}
              </Link>
            ) : (
              <button type="button" disabled className={`${CK_BUTTON_SECONDARY} w-full`}>
                {b.button}
              </button>
            )}
          </li>
        ))}
      </ul>
      {other}
    </section>
  )
}
