/** "2026-12-10 10:00:00.123456+00": how Postgres writes a time that a raw SQL figure returns. */
const POSTGRES =
  /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(\.\d{1,3})?\d*(?:([+-]\d{2})(?::?(\d{2}))?|Z)?$/

/**
 * A time from the server as a Date. Node reads Postgres's own format, the phone's engine (Hermes)
 * does not and throws "Invalid time value", so it is written as ISO first.
 */
export function serverDate(at: Date | string): Date {
  if (typeof at !== 'string') return at
  const m = POSTGRES.exec(at)
  if (!m) return new Date(at)
  const zone = m[4] ? `${m[4]}:${m[5] ?? '00'}` : 'Z'
  return new Date(`${m[1]}T${m[2]}${m[3] ?? ''}${zone}`)
}
