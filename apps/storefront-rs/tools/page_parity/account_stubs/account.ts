export const storeTimeZone = async () =>
  (globalThis as unknown as { __acct: { timeZone: string } }).__acct.timeZone
