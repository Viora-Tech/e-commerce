// The signed-in shopper of the case.
type Me = { id: string; email: string | null; name: string | null; phone: string | null }
const me = () => (globalThis as unknown as { __acct: { me: Me } }).__acct.me
export const requireCustomer = async () => me()
export const currentCustomer = async () => me()
