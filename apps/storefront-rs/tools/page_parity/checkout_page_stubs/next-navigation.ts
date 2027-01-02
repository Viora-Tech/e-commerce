// `next/navigation` for the checkout page generator: the path and query come from the case
// (`CK_PATH`, `CK_SEARCH`), set by the generator before each render.
export const useRouter = () => ({ refresh() {}, push() {}, replace() {} })
export const usePathname = () => (globalThis as { CK_PATH?: string }).CK_PATH ?? '/checkout'
export const useSearchParams = () =>
  new URLSearchParams((globalThis as { CK_SEARCH?: string }).CK_SEARCH ?? '')
export const notFound = () => {
  throw new Error('notFound')
}
export const redirect = (to: string) => {
  throw new Error(`redirect ${to}`)
}
