//! Row-level security check on the database login. Every store query here leans on RLS
//! (`set_config('app.store_id', …)` in each transaction, `docs/rust-api-rules.md`): many of
//! them carry no `store_id` filter of their own (`select … from theme where role = 'main'
//! limit 1`, `/products.json`, the collection list). A login that skips RLS (a superuser, a
//! BYPASSRLS role, or the tables' owner on a table without FORCE) sees every store's rows: the
//! page draws another store's live theme (31 Dec: Waimers' pages said `not-imported`, the theme
//! picked was another store's) and the JSON lists other stores' products.
//!
//! So the server checks its login once and, when RLS would not apply, answers no store request
//! itself: pages and files hand back to Next (`404` + `x-plain-skip-reason: db-role-skips-rls`),
//! shopper actions too (`501` + `x-rs-fallback`). The fix is the login: the `app` role.

use std::sync::atomic::{AtomicU8, Ordering};

/// Why a request was handed back because of the login.
pub const REASON: &str = "db-role-skips-rls";

/// The tables whose rows decide a page. A theme or product from another store is a wrong page.
const TABLES: [&str; 2] = ["theme", "product"];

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
/// listed table RLS is on and, when the login owns the table, forced. A table missing from
/// the answer counts as not held.
pub fn applies(superuser: bool, bypass: bool, tables: &[TableRls], expected: usize) -> bool {
    !superuser && !bypass && tables.len() == expected && tables.iter().all(|t| t.enabled && (t.forced || !t.owned))
}

/// Asks the database about the current login. None when it cannot be asked (database down).
pub async fn check(pool: &deadpool_postgres::Pool) -> Option<bool> {
    check_detail(pool).await.map(|(held, _)| held)
}

/// The verdict plus the facts behind it, in words for the error line: the login's name, its
/// superuser and BYPASSRLS flags, and each table's RLS, FORCE and owner state.
pub async fn check_detail(pool: &deadpool_postgres::Pool) -> Option<(bool, String)> {
    let c = pool.get().await.ok()?;
    let role = c
        .query_opt("select current_user::text, rolsuper, rolbypassrls from pg_roles where rolname = current_user", &[])
        .await
        .ok()??;
    let names: Vec<String> = TABLES.iter().map(|t| t.to_string()).collect();
    let rows = c
        .query(
            "select c.relname::text, c.relrowsecurity, c.relforcerowsecurity, c.relowner = (select oid from pg_roles where rolname = current_user) \
             from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relname = any($1)",
            &[&names],
        )
        .await
        .ok()?;
    let tables: Vec<TableRls> = rows.iter().map(|r| TableRls { enabled: r.get(1), forced: r.get(2), owned: r.get(3) }).collect();
    let (name, superuser, bypass): (String, bool, bool) = (role.get(0), role.get(1), role.get(2));
    let per_table: Vec<String> = rows
        .iter()
        .map(|r| format!("{} rls={} force={} owner={}", r.get::<_, String>(0), r.get::<_, bool>(1), r.get::<_, bool>(2), r.get::<_, bool>(3)))
        .collect();
    let detail = format!("login {name} superuser={superuser} bypassrls={bypass}; {}", per_table.join(", "));
    Some((applies(superuser, bypass, &tables, TABLES.len()), detail))
}

/// The login's verdict, asked once: 0 not known yet, 1 RLS applies, 2 it does not.
pub struct Guard(AtomicU8);

impl Default for Guard {
    fn default() -> Self {
        Self::new()
    }
}

impl Guard {
    pub const fn new() -> Self {
        Self(AtomicU8::new(0))
    }

    /// True when store requests may be answered here. Until the database has answered once,
    /// every request asks again (and is handed back while it cannot be asked).
    pub async fn ok(&self, pool: &deadpool_postgres::Pool) -> bool {
        match self.0.load(Ordering::Relaxed) {
            1 => true,
            2 => false,
            _ => match check_detail(pool).await {
                Some((held, detail)) => {
                    if !held {
                        eprintln!(
                            "storefront-rs: ERROR the DATABASE_URL login is not held by row-level security ({detail}): \
                             every store request is handed back to Next ({REASON}). Use the `app` role."
                        );
                    }
                    self.0.store(if held { 1 } else { 2 }, Ordering::Relaxed);
                    held
                }
                None => false,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HELD: TableRls = TableRls { enabled: true, forced: true, owned: false };

    #[test]
    fn app_role_is_held() {
        assert!(applies(false, false, &[HELD, HELD], 2));
        // Not the owner: FORCE does not matter.
        assert!(applies(false, false, &[TableRls { forced: false, ..HELD }, HELD], 2));
        // The owner of a forced table is held.
        assert!(applies(false, false, &[TableRls { owned: true, ..HELD }, HELD], 2));
    }

    #[test]
    fn superuser_or_bypass_is_not_held() {
        // The live case (31 Dec): the main theme query then picks another store's theme.
        assert!(!applies(true, false, &[HELD, HELD], 2));
        assert!(!applies(false, true, &[HELD, HELD], 2));
    }

    #[test]
    fn owner_of_unforced_or_rls_off_table_is_not_held() {
        assert!(!applies(false, false, &[TableRls { forced: false, owned: true, ..HELD }, HELD], 2));
        assert!(!applies(false, false, &[TableRls { enabled: false, ..HELD }, HELD], 2));
        // A table not found (another schema) is not trusted.
        assert!(!applies(false, false, &[HELD], 2));
    }

    /// Against a real database when `RS_TEST_DATABASE_URL` (a login RLS holds, e.g. `app`) and
    /// `RS_TEST_DATABASE_URL_SUPER` (one it does not, e.g. `postgres`) are set; skipped otherwise.
    #[tokio::test]
    async fn real_logins() {
        let pool = |url: String| {
            let cfg: tokio_postgres::Config = url.parse().unwrap();
            let mgr = deadpool_postgres::Manager::from_config(cfg, tokio_postgres::NoTls, deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast });
            deadpool_postgres::Pool::builder(mgr).max_size(1).build().unwrap()
        };
        if let Ok(url) = std::env::var("RS_TEST_DATABASE_URL") {
            assert_eq!(check(&pool(url)).await, Some(true));
        }
        if let Ok(url) = std::env::var("RS_TEST_DATABASE_URL_SUPER") {
            let p = pool(url);
            assert_eq!(check(&p).await, Some(false));
            let g = Guard::new();
            assert!(!g.ok(&p).await);
            assert!(!g.ok(&p).await);
        }
    }
}
