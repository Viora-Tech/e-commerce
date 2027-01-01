// `next/navigation` for the order page generator: the page's own path.
export const usePathname = () =>
  `/account/orders/${(globalThis as unknown as { __acct: { order: { number: number } } }).__acct.order.number}`
export function notFound(): never {
  throw new Error('not found')
}
export function redirect(to: string): never {
  throw new Error(`redirect ${to}`)
}
