import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import { CK_BUTTON_SECONDARY } from '@/lib/checkout-classes'
import ReturnsHead from './returns-head'

type ReturnsClosedProps = {
  /** `wa.me` link from the store's contact number, when it has one. */
  whatsapp: string | null
  /** The store's contact email, when it has one. */
  email: string | null
  /** Other words than "Returns aren't open online", e.g. claims closed for this customer. */
  title?: string
  body?: string
}

const copy = returnsPageContent.closed

/** Returns are off online ("Let customers ask for returns online"): how to reach the shop instead. */
export default function ReturnsClosed({
  whatsapp,
  email,
  title = copy.title,
  body = copy.body,
}: ReturnsClosedProps) {
  // Render logic
  return (
    <div className="mx-auto! flex max-w-[34rem] flex-col gap-4">
      <ReturnsHead step={null} title={title} body={body} />
      {whatsapp || email ? (
        <div className="flex flex-wrap gap-3">
          {whatsapp ? (
            <a
              href={whatsapp}
              target="_blank"
              rel="noopener noreferrer"
              className={CK_BUTTON_SECONDARY}
            >
              <CheckoutIcon name="whatsapp" className="size-4 text-ck-success" />
              {copy.whatsapp}
            </a>
          ) : null}
          {email ? (
            <a href={`mailto:${email}`} className={CK_BUTTON_SECONDARY}>
              {copy.email}
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
