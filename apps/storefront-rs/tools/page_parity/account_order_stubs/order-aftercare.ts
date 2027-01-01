// `orderAftercare`: the case's exchange window and warranty cover (null: both off, no requests).
type Cover = { open: boolean; lines: { endsAt: string | null; covered: boolean; claimable: number }[] }
type After = { exchange: null; cover: Cover | null; requests: unknown[] } | null
export const orderAftercare = async () => {
  const a = (globalThis as unknown as { __acct: { aftercare: After } }).__acct.aftercare
  if (!a) return null
  return {
    ...a,
    cover: a.cover && {
      ...a.cover,
      lines: a.cover.lines.map((l) => ({ ...l, endsAt: l.endsAt ? new Date(l.endsAt) : null })),
    },
  }
}
