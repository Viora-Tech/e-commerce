// `lib/shopper-login` for the Profile page generator: the case's passkeys and linked sign-ins
// (none: with any, the Security card shows and Rust hands the page back) and the host.
type Sec = { passkeys?: unknown[]; identities?: unknown[] }
const sec = () => ((globalThis as unknown as { __acct: { security?: Sec } }).__acct.security ?? {})
export const securityOverview = async () => ({ passkeys: sec().passkeys ?? [], identities: sec().identities ?? [] })
export const requestOrigin = async () => ({ origin: 'https://shop.in', hostname: 'shop.in' })
