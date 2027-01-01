// `next/navigation` for the thank-you generator.
export const useRouter = () => ({ refresh() {}, push() {}, replace() {} })
export const usePathname = () => '/checkout/thank-you/1'
export const notFound = () => {
  throw new Error('notFound')
}
export const redirect = (to: string) => {
  throw new Error(`redirect ${to}`)
}
