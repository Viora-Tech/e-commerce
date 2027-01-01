// `@commerce/blocks` for the thank-you parity generator: the real `formatPaise` and the money
// format context `CheckoutMoney` resets (a plain React context).
import { createContext } from 'react'

export { formatPaise } from '../money/blocks-money'
export const MoneyFormatContext = createContext<unknown>(null)
