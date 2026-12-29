//! Hand-back log: every request this server hands to Next (`x-plain-skip-reason` on a page, `x-rs-fallback` on an action)
//! is counted here by path and reason, and written once a minute to `rust_handback`
//! (one row per day, server, path and reason). A month of these rows is the list of what is left
//! before Next can be switched off. Counting never slows or fails a request: the map is in memory,
//! a database error only drops that minute's counts.
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use deadpool_postgres::Pool;

/// Which server wrote the row (`rust_handback.service`).
const SERVICE: &str = "storefront-rs";
/// More distinct keys than this in one minute are not counted (a flood of odd paths).
const MAX_KEYS: usize = 5000;

static COUNTS: Mutex<Option<HashMap<(String, String), i64>>> = Mutex::new(None);

fn clip(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

/// Counts one hand-back of `path` (a procedure such as `orders.cancel`) for `reason`.
pub fn record(path: &str, reason: &str) {
    let Ok(mut g) = COUNTS.lock() else { return };
    let map = g.get_or_insert_with(HashMap::new);
    let key = (clip(path, 200), clip(reason, 300));
    if map.len() >= MAX_KEYS && !map.contains_key(&key) {
        return;
    }
    *map.entry(key).or_insert(0) += 1;
}

/// A request path with handles taken out, so one row stands for one kind of page:
/// `/products/veil-glasspad` → `/products/*`; `/rs/actions/cart-add` stays.
pub fn path_kind(path: &str) -> String {
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let Some(first) = segs.first() else { return "/".into() };
    let fixed = matches!(*first, "rs" | "api" | "cart" | "checkout");
    // A market subfolder (`/ae/products/x`) keeps its next segment too.
    let keep = if first.len() == 2 && segs.len() > 2 { 2 } else { 1 };
    let mut out = String::new();
    for (i, s) in segs.iter().take(4).enumerate() {
        out.push('/');
        out.push_str(if i < keep || fixed { s } else { "*" });
    }
    out
}

/// Writes the counts once a minute; rows older than 90 days are removed once an hour.
pub fn spawn_flusher(pool: Pool) {
    if std::env::var("RUST_HANDBACK_LOG").ok().as_deref() == Some("0") {
        return;
    }
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        let mut minutes: u32 = 0;
        loop {
            tick.tick().await;
            minutes = minutes.wrapping_add(1);
            let batch = match COUNTS.lock() {
                Ok(mut g) => g.take().unwrap_or_default(),
                Err(_) => continue,
            };
            let Ok(client) = pool.get().await else { continue };
            for ((path, reason), hits) in batch {
                let r = client
                    .execute(
                        "insert into rust_handback (day, service, path, reason, hits) \
                         values ((now() at time zone 'Asia/Kolkata')::date, $1, $2, $3, $4) \
                         on conflict (day, service, path, reason) \
                         do update set hits = rust_handback.hits + excluded.hits, last_at = now()",
                        &[&SERVICE, &path, &reason, &hits],
                    )
                    .await;
                if let Err(e) = r {
                    eprintln!("hand-back log: {e}");
                    break;
                }
            }
            if minutes % 60 == 1 {
                let _ = client.execute("delete from rust_handback where day < current_date - 90", &[]).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::path_kind;

    #[test]
    fn handles_are_taken_out() {
        assert_eq!(path_kind("/products/veil-glasspad"), "/products/*");
        assert_eq!(path_kind("/ae/products/veil-glasspad"), "/ae/products/*");
        assert_eq!(path_kind("/collections/mice/products.json"), "/collections/*/*");
        assert_eq!(path_kind("/rs/actions/cart-add"), "/rs/actions/cart-add");
        assert_eq!(path_kind("/"), "/");
    }
}
