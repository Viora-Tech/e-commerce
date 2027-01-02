// `@commerce/blocks` for the checkout page generator: the real money formatting (the package's
// own `money-format.ts` and `money.ts`), and stand-ins for what the drawn cases never show
// (the EMI app's block is a hand-back in Rust; pixels fire in the browser only).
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
export const trackCommerce = () => undefined
export const EmiOffersBlock = () => {
  throw new Error('EmiOffersBlock is a hand-back, never drawn in a case')
}
