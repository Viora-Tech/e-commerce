// `next/navigation` for the account parity generator: the Orders page's own path.
export const usePathname = () => '/account'
export function redirect(to: string): never {
  throw new Error(`redirect ${to}`)
}
