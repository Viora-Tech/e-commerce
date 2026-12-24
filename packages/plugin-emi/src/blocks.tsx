import type { EmiOffersContext } from '@commerce/blocks'
import { EmiOffersBlock } from '@commerce/blocks/app-parts'
import type { AppBlockDefinition, AppEmbedDefinition } from '@commerce/plugins'
import { EMI_PAY_LATER_ID } from './offer'

function render(props: { puck?: { metadata?: Record<string, unknown> } }) {
  const context = (
    props.puck?.metadata?.appBlockContext as { emiOffers?: EmiOffersContext | null } | undefined
  )?.emiOffers
  return <EmiOffersBlock context={context} />
}

/**
 * The EMI & pay later app's storefront block, for a merchant who wants the
 * offer somewhere other than under the price (the app already puts it there).
 * It draws the same line and plans list. The product page route works the
 * offer out for the product's first purchasable variant and hands it over as
 * `appBlockContext.emiOffers`; the copy under the price follows variant
 * switching, this one stays on that first variant. No DB or Next.js import,
 * so the admin editor's client bundle can import it too.
 */
export const emiBlocks: AppBlockDefinition[] = [
  {
    type: `${EMI_PAY_LATER_ID}/EmiOffers`,
    label: 'EMI offers',
    description:
      'Shows "or ₹X/month" with the cheapest EMI, and every plan from your EMI providers.',
    icon: 'CreditCard',
    fields: {},
    defaultProps: {},
    render: render as unknown as AppBlockDefinition['render'],
  },
]

const yesNo = [
  { label: 'Show', value: true },
  { label: 'Hide', value: false },
]

/**
 * The app's embed, "EMI offers" in Customize → App embeds: where the store shows the EMI offer.
 * Off until the merchant turns it on (installing the app shows nothing by itself). On, it shows
 * the card under the price on product pages and the "or ₹X/month" line on product cards, each
 * one a setting. It draws nothing of its own: the product page and the product cards read it
 * (`emiPlacement` in `@commerce/core/theme`, which also carries the older switches over).
 */
export const emiEmbeds: AppEmbedDefinition[] = [
  {
    type: `${EMI_PAY_LATER_ID}/Offers`,
    label: 'EMI offers',
    description: 'Shows the monthly EMI price to shoppers in India.',
    fields: {
      underPrice: { type: 'radio', label: 'Under the price on product pages', options: yesNo },
      onCards: { type: 'radio', label: 'On product cards', options: yesNo },
    },
    defaultProps: { underPrice: true, onCards: true },
    enabledByDefault: false,
    // The card under the price, the line on product cards and the cart's offer; nothing on home,
    // content pages or blogs.
    drawsOn: ['product', 'collection', 'search', 'cart'],
    render: () => null,
  },
]
