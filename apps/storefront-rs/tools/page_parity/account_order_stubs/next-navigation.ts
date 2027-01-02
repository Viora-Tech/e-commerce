// `next/navigation` for the account page generators: the page's own path (the case's `path`, else
// its order's).
export const usePathname = () => {
  const c = (globalThis as unknown as { __acct: { path?: string; order?: { number: number } } }).__acct
  return c.path ?? `/account/orders/${c.order?.number}`
}
export function notFound(): never {
  throw new Error('not found')
}
export function redirect(to: string): never {
  throw new Error(`redirect ${to}`)
}
// The review sheet's router: it only refreshes after a review is sent, which never happens here.
export const useRouter = () => ({ refresh() {}, push() {}, replace() {} })
