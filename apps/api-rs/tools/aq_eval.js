await (async () => {
  const { PgDialect } = await load('drizzle-orm/pg-core')
  const { sql } = await load('drizzle-orm')
  const core = await load('@commerce/core')
  const states = await load('@commerce/core/states')
  const aq = await load('@commerce/core/analytics-query')
  const d = new PgDialect()
  const lit = (v) => typeof v === 'boolean' ? String(v) : typeof v === 'number' && Number.isInteger(v) ? String(v) : typeof v === 'string' ? `'${v.replaceAll("'", "''")}'` : (() => { throw new Error('param ' + typeof v) })()
  const r = (s) => { const q = d.sqlToQuery(s); return q.sql.replace(/\$(\d+)/g, (_, n) => lit(q.params[Number(n) - 1])) }
  const test = (v) => sql.join([sql.raw('{{'), v, sql.raw('}}')])
  const out = { tables: {}, notTest: r(core.notTestOrder), states: states.INDIAN_STATE_NAMES, fields: {}, cancelled: [...m.CANCELLED_METRICS] }
  for (const t of aq.QUERY_TABLE_NAMES) {
    const a = m.tableSql(t, 'full', {}), b = m.tableSql(t, 'full', { withCancelled: true })
    out.tables[t] = {
      exprs: Object.fromEntries(Object.entries(a.exprs).map(([k, v]) => [k, r(v)])),
      filters: Object.fromEntries(Object.entries(a.filters).map(([k, f]) => [k, r(f(test))])),
      from: r(a.from), base: r(a.base), baseCancelled: r(b.base), at: r(a.at),
    }
    out.fields[t] = aq.fieldsOf(t).map((f) => ({ name: f.name, type: f.type, role: f.role, filterOnly: f.filterOnly ?? false, values: f.values ? [...f.values] : null }))
  }
  return out
})()
