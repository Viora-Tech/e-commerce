// `loyaltyViewFor`: the case's program and member (only what the Orders page reads), or null
// without the app.
type Loyalty = { live: boolean; member: { points: number } | null; rewards: unknown[] }
export const loyaltyViewFor = async () => {
  const l = (globalThis as unknown as { __acct: { loyalty?: Loyalty } }).__acct.loyalty
  return l ? { live: l.live, member: l.member, rewards: l.rewards, pointPaise: 100 } : null
}
