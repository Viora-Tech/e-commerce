//! Hand-back log: every call this server answers with `x-api-rs: fallback` (TS has to answer it)
//! is counted here by procedure and reason, and written once a minute to `rust_handback`
//! (one row per day, server, path and reason). A month of these rows is the list of what is left
//! before Next can be switched off. Counting never slows or fails a request: the map is in memory,
//! a database error only drops that minute's counts.
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use deadpool_postgres::Pool;

/// Which server wrote the row (`rust_handback.service`).
const SERVICE: &str = "api-rs";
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

/// `/api/rpc/orders/cancel` → `orders.cancel`; other paths stay as they are.
pub fn procedure_of(uri_path: &str) -> String {
    match uri_path.strip_prefix("/api/rpc/") {
        Some(rest) => rest.trim_matches('/').replace('/', "."),
        None => uri_path.to_string(),
    }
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
