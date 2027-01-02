/**
 * A script's JSON call (a theme action, a buy box or cart button) comes from a page on this
 * host: the body is JSON (a cross-site page cannot send that without a preflight the route never
 * answers) and a present `Origin` is this host, as Next checks for its server actions. Plain
 * form posts use `sameOriginForm` (`./same-origin-form.ts`).
 */
export function sameOrigin(req: Request): boolean {
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return false
  const origin = req.headers.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).host === req.headers.get('host')
  } catch {
    return false
  }
}
