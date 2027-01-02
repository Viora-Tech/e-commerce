// `@commerce/blocks` for the checkout page generator: the real money formatting (the package's
// own `money-format.ts` and `money.ts`) and the EMI app's block (its plans line in the payment
// step), and a stand-in for the pixels, which fire in the browser only.
export { formatPaise } from '../pk/blocks/src/money'
export {
  MarketPricingContext,
  MoneyFormatContext,
  useFormatCart,
  useFormatPaise,
  useFormatSaving,
  useMarketPricing,
} from '../pk/blocks/src/money-format'
export { EMI_PAY_CHOICES } from '../pk/blocks/src/app-blocks/emi-offers-view'
export { default as EmiOffersBlock } from '../pk/blocks/src/app-blocks/emi-offers-block'
export const trackCommerce = () => undefined
