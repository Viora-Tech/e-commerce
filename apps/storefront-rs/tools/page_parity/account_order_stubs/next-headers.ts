// The market's language from the case (`locale`, as the proxy's `x-market-locale`); no other header.
export const headers = async () => {
  const locale = (globalThis as { __acct?: { locale?: string } }).__acct?.locale
  return new Map<string, string>(locale ? [['x-market-locale', locale]] : [])
}
