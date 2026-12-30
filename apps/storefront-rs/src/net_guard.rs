//! Tests never reach a real outside host (a courier, a payment or EMI provider, email, AI,
//! Cloudflare, Google, S3/R2). Every outgoing HTTP request of this server goes through
//! `couriers::base::request` or `pages::render::main_product::emi_plans`; both call `check` with
//! the address they are about to call. In a test build an address that is not this machine is a
//! failure (a panic), so a test that forgot its local fake fails loudly instead of calling out,
//! as happened on 29 Dec (courier lookups) and 30 Dec (S3). Outside tests it does nothing.

/// The host of `url` (no port, lower case), or the whole string when it does not parse.
fn host_of(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(u) => u.host_str().unwrap_or("").trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase(),
        Err(_) => url.to_ascii_lowercase(),
    }
}

/// This machine: `localhost`, `*.localhost`, 127.0.0.0/8, `::1`.
pub fn is_local(url: &str) -> bool {
    let h = host_of(url);
    h == "localhost" || h.ends_with(".localhost") || h == "::1" || h.split('.').next() == Some("127") && h.split('.').count() == 4 && h.split('.').all(|p| p.parse::<u8>().is_ok())
}

/// Panics in a test build when `url` is not on this machine.
pub fn check(url: &str) {
    if cfg!(test) && !is_local(url) {
        panic!("a test tried to reach a real outside host ({}); point it at a local fake", host_of(url));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_hosts_pass() {
        for u in ["http://localhost:4010/x", "http://127.0.0.1:9/a", "http://[::1]:80/", "http://fake.localhost/"] {
            assert!(is_local(u), "{u}");
            check(u);
        }
    }

    #[test]
    fn real_hosts_are_refused() {
        for u in ["https://track.delhivery.com/api", "https://api.snapmint.com/v1", "https://s3.ap-south-1.amazonaws.com/b", "https://127.0.0.1.evil.com/", "not a url"] {
            assert!(!is_local(u), "{u}");
            assert!(std::panic::catch_unwind(|| check(u)).is_err(), "{u} must fail the test");
        }
    }
}
