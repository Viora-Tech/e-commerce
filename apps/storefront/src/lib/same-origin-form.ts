/**
 * A plain form post is only taken from this shop's own pages. Its `Origin` (sent by every current
 * browser on a POST) must be this host: `host`, or `x-forwarded-host`, the ones Next compares a
 * server action's `Origin` with; a cross-site form can set neither. Only when a browser sent no
 * `Origin` at all is its `Referer` checked the same way. With neither it is refused, as is
 * `Origin: null` (a sandboxed or privacy-stripped cross-site post) and a broken `Origin`.
 */
export function sameOriginForm(req: Request): boolean {
  const origin = req.headers.get('origin')
  const from = origin ?? req.headers.get('referer')
  if (!from) return false
  let fromHost: string
  try {
    fromHost = new URL(from).host
  } catch {
    return false
  }
  const host = req.headers.get('host')
  const forwarded = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  return (!!host && fromHost === host) || (!!forwarded && fromHost === forwarded)
}
