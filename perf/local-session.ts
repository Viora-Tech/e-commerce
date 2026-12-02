/** Local-only helpers shared by the perf scripts: .env, psql via docker, a signed admin session. */
import { execFileSync } from 'node:child_process'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const root = join(
  dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')),
  '..',
)

// --- env + database ------------------------------------------------------------------------
export const env = Object.fromEntries(
  readFileSync(join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => {
      const i = l.indexOf('=')
      return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '')]
    }),
)
const PG = env.PG_CONTAINER ?? 'main-postgres-1'
export function sql(query: string): string[][] {
  const out = execFileSync(
    'docker',
    ['exec', '-i', PG, 'psql', '-U', 'postgres', '-d', 'commerce', '-At', '-F', '\t'],
    { input: query, encoding: 'utf8' },
  )
  return out
    .split('\n')
    .filter(Boolean)
    .map((r) => r.split('\t'))
}
export const lit = (s: string) => `'${s.replace(/'/g, "''")}'`

export function createSession(): { cookie: string; storeId: string } {
  const email = env.SEED_OWNER_EMAIL
  if (!email || !env.AUTH_SECRET) throw new Error('SEED_OWNER_EMAIL and AUTH_SECRET needed in .env')
  const [row] = sql(
    `select u.id, sm.store_id, s.organization_id from "user" u
     join store_member sm on sm.user_id = u.id join store s on s.id = sm.store_id
     where lower(u.email) = lower(${lit(email)}) order by sm.created_at limit 1`,
  )
  if (!row) throw new Error('owner has no store membership in the local database')
  // The session's active organization is the store's Better Auth organization (`org_...`).
  const [userId, storeId, orgId] = row
  const token = randomBytes(24).toString('base64url')
  sql(
    `insert into session (id, token, user_id, expires_at, active_organization_id)
     values (${lit(`perf_${randomUUID()}`)}, ${lit(token)}, ${lit(userId)}, now() + interval '1 day', ${lit(orgId)})`,
  )
  const sig = createHmac('sha256', env.AUTH_SECRET).update(token).digest('base64')
  return { cookie: encodeURIComponent(`${token}.${sig}`), storeId }
}

/** Removes the sessions this script created. */
export function dropSessions() {
  sql(`delete from session where left(id, 5) = 'perf_'`)
}
