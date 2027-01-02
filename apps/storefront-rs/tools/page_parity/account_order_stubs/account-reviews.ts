// `orderReviews` (lib/account-reviews.ts): the case's review state (`reviews`), or none.
export const orderReviews = async () => (globalThis as { __acct?: { reviews?: unknown } }).__acct?.reviews ?? null
