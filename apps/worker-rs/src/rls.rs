//! Row-level security check on the database login, before any job runs. Every store job here
//! leans on RLS (`set_config('app.store_id', …)` in `db::with_store`): many queries carry no
//! `store_id` filter of their own. A login that skips RLS (a superuser, a BYPASSRLS role, or the
//! owner of a table without FORCE) would read and write other stores' rows inside a job meant
//! for one store (31 Dec: storefront-rs on live listed another store's products).
//!
//! So `worker-rs run` checks its login once and refuses to start when RLS would not hold it.
//! Nothing is taken from the queues; the error says what to fix (the `app` role). Same rule as
//! apps/storefront-rs/src/platform/rls.rs.

/// The tables checked. A login RLS skips on any of them is not trusted with store jobs.
const TABLES: [&str; 3] = ["store", "product", "order"];

/// One table's RLS facts for the current login.
#[derive(Debug, Clone, Copy)]
pub struct TableRls {
    /// `relrowsecurity`: RLS is on for the table.
    pub enabled: bool,
    /// `relforcerowsecurity`: the owner is held to it too.
    pub forced: bool,
    /// The current login owns the table.
    pub owned: bool,
}

/// Whether RLS holds this login to its store: not a superuser, not BYPASSRLS, and on every
/// listed table RLS is on and, when the login owns the table, forced. A missing table counts
/// as not held.
pub fn applies(superuser: bool, bypass: bool, tables: &[TableRls], expected: usize) -> bool {
    !superuser && !bypass && tables.len() == expected && tables.iter().all(|t| t.enabled && (t.forced || !t.owned))
}

/// What the check found, in words for the error line.
pub struct Verdict {
    pub held: bool,
    pub detail: String,
}

/// Asks the database about the current login.
pub async fn check(pool: &deadpool_postgres::Pool) -> anyhow::Result<Verdict> {
    let c = pool.get().await?;
    let role = c.query_one("select current_user::text, rolsuper, rolbypassrls from pg_roles where rolname = current_user", &[]).await?;
    let names: Vec<String> = TABLES.iter().map(|t| t.to_string()).collect();
    let rows = c
        .query(
            "select c.relname::text, c.relrowsecurity, c.relforcerowsecurity, \
             c.relowner = (select oid from pg_roles where rolname = current_user) \
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') \
             and c.relname = any($1)",
            &[&names],
        )
        .await?;
    let tables: Vec<TableRls> = rows.iter().map(|r| TableRls { enabled: r.get(1), forced: r.get(2), owned: r.get(3) }).collect();
    let (name, superuser, bypass): (String, bool, bool) = (role.get(0), role.get(1), role.get(2));
    let per_table: Vec<String> = rows
        .iter()
        .map(|r| format!("{} rls={} force={} owner={}", r.get::<_, String>(0), r.get::<_, bool>(1), r.get::<_, bool>(2), r.get::<_, bool>(3)))
        .collect();
    let detail = format!("login {name} superuser={superuser} bypassrls={bypass}; {}", per_table.join(", "));
    Ok(Verdict { held: applies(superuser, bypass, &tables, TABLES.len()), detail })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELD: TableRls = TableRls { enabled: true, forced: true, owned: false };

    #[test]
    fn app_role_is_held() {
        assert!(applies(false, false, &[HELD, HELD, HELD], 3));
        assert!(applies(false, false, &[TableRls { forced: false, ..HELD }, HELD, HELD], 3));
        assert!(applies(false, false, &[TableRls { owned: true, ..HELD }, HELD, HELD], 3));
    }

    #[test]
    fn superuser_bypass_or_unforced_owner_is_not_held() {
        assert!(!applies(true, false, &[HELD, HELD, HELD], 3));
        assert!(!applies(false, true, &[HELD, HELD, HELD], 3));
        assert!(!applies(false, false, &[TableRls { forced: false, owned: true, ..HELD }, HELD, HELD], 3));
        assert!(!applies(false, false, &[TableRls { enabled: false, ..HELD }, HELD, HELD], 3));
        assert!(!applies(false, false, &[HELD, HELD], 3));
    }
}
