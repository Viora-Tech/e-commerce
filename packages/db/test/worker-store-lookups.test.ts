import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'
import { createDb } from '../src/client'

/**
 * The worker logs in as the `app` role (NOBYPASSRLS), like admin and storefront. With no store
 * set it sees no store's rows, so every sweep and webhook finds its stores through a SECURITY
 * DEFINER lookup (`stores_with_*`, `stores_for_platform_account`, ...) and then works per store
 * inside `withStore`. A lookup written as SECURITY INVOKER would quietly return nothing on the
 * app login (13 Dec 2026: the worker moves off the superuser login, see
 * docs/handoff/changes/2026-12-13-worker-app-login.md).
 */
const owner = createDb(process.env.DATABASE_URL_OWNER as string)
const app = createDb(process.env.DATABASE_URL as string)

afterAll(async () => {
  await owner.$client.end()
  await app.$client.end()
})

/** Every `select <fn>(` in the db package's lookup files: the functions the worker calls. */
function lookupsInSource(): string[] {
  const files = ['../src/resolve-store.ts', '../src/store-sweeps.ts']
  const names = new Set<string>()
  for (const f of files) {
    const text = readFileSync(resolve(import.meta.dirname, f), 'utf8')
    for (const m of text.matchAll(/select (?:\* from )?([a-z_]+)\(/g)) {
      if (m[1]) names.add(m[1])
    }
  }
  return [...names]
}

/** Lookups called from core billing (`plan_payment_store`, ...), outside the two files above. */
const BILLING_LOOKUPS = [
  'stores_with_plan_due',
  'stores_with_app_renewals',
  'stores_with_paid_period',
  'stores_with_due_usage_bills',
  'plan_payment_store',
  'usage_bill_store',
  'app_purchase_store',
  'autopay_store',
  'ai_credit_topup_store',
]

type Fn = { name: string; definer: boolean; app_can_run: boolean; owner_bypasses: boolean }

async function functionFacts(names: string[]): Promise<Fn[]> {
  return owner.execute<Fn>(sql`
    select p.proname as name,
           bool_and(p.prosecdef) as definer,
           bool_and(has_function_privilege('app', p.oid, 'EXECUTE')) as app_can_run,
           bool_and(r.rolsuper or r.rolbypassrls) as owner_bypasses
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    join pg_roles r on r.oid = p.proowner
    where p.proname = any(${sql.raw(`array[${names.map((n) => `'${n}'`).join(',')}]::text[]`)})
    group by p.proname
    order by 1
  `)
}

describe('worker store lookups under the app role', () => {
  it('every lookup the db package calls is SECURITY DEFINER, owned by an RLS-bypassing role, and runnable by app', async () => {
    const names = [...new Set([...lookupsInSource(), ...BILLING_LOOKUPS])]
    expect(names.length).toBeGreaterThan(40)
    const facts = await functionFacts(names)
    const missing = names.filter((n) => !facts.some((f) => f.name === n))
    expect(missing, 'called from code but missing in the database').toEqual([])
    const bad = facts
      .filter((f) => !(f.definer && f.app_can_run && f.owner_bypasses))
      .map((f) => f.name)
    expect(bad, 'would return nothing (or fail) on the app login').toEqual([])
  })

  it('every stores_with_* / stores_for_* function in the schema is SECURITY DEFINER and runnable by app', async () => {
    const rows = await owner.execute<{ name: string }>(sql`
      select distinct p.proname as name from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      where p.proname like 'stores\_with\_%' or p.proname like 'stores\_for\_%'
    `)
    expect(rows.length).toBeGreaterThan(40)
    const facts = await functionFacts(rows.map((r) => r.name))
    const bad = facts
      .filter((f) => !(f.definer && f.app_can_run && f.owner_bypasses))
      .map((f) => f.name)
    expect(bad).toEqual([])
  })

  it('the app login itself does not bypass RLS and can call a sweep lookup with no store set', async () => {
    const [me] = await app.execute<{ bypasses: boolean }>(sql`
      select rolsuper or rolbypassrls as bypasses from pg_roles where rolname = current_user
    `)
    expect(me?.bypasses).toBe(false)
    await expect(app.execute(sql`select stores_with_open_shipments() as id`)).resolves.toBeDefined()
  })
})
