// `inStore` over a stand-in transaction: the review query answers the case's written reviews.
type Acct = { written: { orderId: string; productId: string }[] }
const acct = () => (globalThis as unknown as { __acct: Acct }).__acct
const tx = {
  selectDistinct: () => ({
    from: () => ({
      where: async (cond: unknown[]) => {
        const ids = (cond[1] as { ids: string[] }).ids
        return acct().written.filter((w) => ids.includes(w.orderId))
      },
    }),
  }),
}
export const inStore = async <T>(_s: string, fn: (t: typeof tx) => Promise<T>) => fn(tx)
