//! Production plumbing around the routes: the signed forward from Next (`forward`), the per-IP
//! limit on Shopify JSON (`rate_limit`), cache clearing on store changes (`store_changes`),
//! plus the health check, request log and graceful shutdown helpers here.
pub mod forward;
pub mod rate_limit;
pub mod rls;
pub mod store_changes;

use std::time::Duration;

/// One line per request: method, path, status, milliseconds, store (or `-`).
pub fn log_line(method: &str, path: &str, status: u16, ms: f64, store: Option<&uuid::Uuid>) -> String {
    let store = store.map(|s| s.to_string()).unwrap_or_else(|| "-".into());
    format!("{method} {path} {status} {ms:.1}ms store={store}")
}

/// Healthy when a pooled connection answers `select 1` within two seconds.
pub async fn db_ok(pool: &deadpool_postgres::Pool) -> bool {
    let check = async {
        let c = pool.get().await.ok()?;
        c.simple_query("select 1").await.ok()
    };
    matches!(tokio::time::timeout(Duration::from_secs(2), check).await, Ok(Some(_)))
}

/// `GET /healthz` on this machine's port; true for a 200 within three seconds.
pub async fn healthcheck(port: u16) -> bool {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let check = async {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        s.write_all(b"GET /healthz HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n").await.ok()?;
        let mut buf = Vec::new();
        s.read_to_end(&mut buf).await.ok()?;
        Some(buf.starts_with(b"HTTP/1.1 200"))
    };
    matches!(tokio::time::timeout(Duration::from_secs(3), check).await, Ok(Some(true)))
}

/// Resolves on SIGTERM (Docker stop) or Ctrl-C.
pub async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
    eprintln!("storefront-rs: shutting down, finishing open requests");
}

/// Milliseconds since the Unix epoch (the limiter's clock, like `Date.now()`).
pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    #[test]
    fn log_line_format() {
        let id = uuid::Uuid::nil();
        assert_eq!(
            super::log_line("GET", "/robots.txt", 200, 1.234, Some(&id)),
            "GET /robots.txt 200 1.2ms store=00000000-0000-0000-0000-000000000000"
        );
        assert_eq!(super::log_line("HEAD", "/x", 404, 0.0, None), "HEAD /x 404 0.0ms store=-");
    }
}
