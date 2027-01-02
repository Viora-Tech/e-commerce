// `orderAftercare`: the case's exchange window, warranty cover and exchanges / claims (null: both
// off, no requests). Dates come back as the Dates core gives.
type Cover = { open: boolean; lines: { endsAt: string | null; covered: boolean; claimable: number }[] }
type Exchange = { why: string; closesAt: string | null }
type Request = { requestedAt: string } & Record<string, unknown>
type After = { exchange: Exchange | null; cover: Cover | null; requests: Request[] } | null
export const orderAftercare = async () => {
  const a = (globalThis as unknown as { __acct: { aftercare: After } }).__acct.aftercare
  if (!a) return null
  return {
    ...a,
    exchange: a.exchange && { ...a.exchange, closesAt: a.exchange.closesAt ? new Date(a.exchange.closesAt) : null },
    cover: a.cover && {
      ...a.cover,
      lines: a.cover.lines.map((l) => ({ ...l, endsAt: l.endsAt ? new Date(l.endsAt) : null })),
    },
    requests: a.requests.map((r) => ({ ...r, requestedAt: new Date(r.requestedAt) })),
  }
}
