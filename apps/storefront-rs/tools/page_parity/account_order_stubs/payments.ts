// `storeCheckoutMethods`: the case's methods (id and label are all the page reads).
export const storeCheckoutMethods = async () =>
  (globalThis as unknown as { __acct: { methods: { id: string; label: string }[] } }).__acct.methods
