// `inStore` over a stand-in transaction: the review query answers the case's written reviews.
type Acct = { written: { orderId: string; productId: string }[] }
const acct = () => (globalThis as unknown as { __acct: Acct }).__acct
const tx = {
  // The order page's balance reads (`balanceView`): the order row (`select()`), then
  // `store.preorder` (`select({ preorder })`, `storePreorderPolicy`), from the case.
  select: (cols?: unknown) => ({
    from: () => ({
      where: async () => {
        const c = acct() as unknown as { balanceOrder?: Record<string, unknown> | null; preorder?: unknown }
        if (cols) return [{ preorder: c.preorder ?? null }]
        const o = c.balanceOrder
        if (!o) return []
        const d = (v: unknown) => (typeof v === 'string' ? new Date(v) : v)
        return [{ ...o, checkoutPaidAt: d(o.checkoutPaidAt), balancePaidAt: d(o.balancePaidAt), balanceRequestedAt: d(o.balanceRequestedAt) }]
      },
    }),
  }),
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
