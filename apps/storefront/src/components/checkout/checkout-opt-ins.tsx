import CheckoutToggle from '@/components/checkout/checkout-toggle'
import { checkoutContent as content } from '@/data/checkout'
import { CK_PANEL } from '@/lib/checkout-classes'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutOptInsProps = { ck: CheckoutFormModel }

/** Shopify asks for email and SMS; here email and WhatsApp, both unticked (audit #153). */
export default function CheckoutOptIns({ ck }: CheckoutOptInsProps) {
  return (
    <div className={`${CK_PANEL} divide-y divide-ck-line`}>
      {(['email', 'whatsapp'] as const).map((channel) => (
        <CheckoutToggle
          key={channel}
          label={content.marketing[channel]}
          checked={Boolean(ck.form.marketing?.[channel])}
          onChange={(on) => ck.handleMarketing(channel, on)}
        />
      ))}
      {ck.orderSharing ? (
        <CheckoutToggle
          label={ck.copy.marketing.shareOrder}
          checked={ck.form.shareOrder === true}
          onChange={ck.handleShareOrder}
        />
      ) : null}
    </div>
  )
}
