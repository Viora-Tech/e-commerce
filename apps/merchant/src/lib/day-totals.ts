type Counted = { totalPaise: number; status: string; isTest?: boolean | null }

/** A day's money and orders for its label; cancelled and test orders do not count. */
export function dayTotals(orders: Counted[]): { paise: number; orders: number } {
  const real = orders.filter((o) => o.status !== 'cancelled' && !o.isTest)
  return { paise: real.reduce((sum, o) => sum + o.totalPaise, 0), orders: real.length }
}
