import { type ComponentType, createElement, type ReactElement } from 'react'
import AccountLayout from '@/app/(admin)/account/layout'

/**
 * An Account page inside the Account frame (its rail beside the page): what the Next
 * `account/layout.tsx` does for every page below it. Routes are `.ts` files, so the frame is
 * put around the page component here.
 */
export function inAccount(Page: ComponentType): () => ReactElement {
  return function AccountRoutePage() {
    return createElement(AccountLayout, null, createElement(Page))
  }
}
