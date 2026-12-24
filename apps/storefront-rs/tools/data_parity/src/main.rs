//! Data parity runner: builds every case `dump.ts` wrote in Rust, diffs it with the TypeScript
//! JSON, and prints parity per page type and the time per context.
//!
//!   DATABASE_URL=postgres://app:app@localhost:5432/commerce \
//!     cargo run --release -- <dump dir>/<label> [--show 5] [--write <dir>]
//!
//! Local database only: it refuses any other host.
#[path = "../../../src/rich.rs"]
mod rich;
#[path = "../../../src/pages/data/mod.rs"]
mod data;

use data::context::{build, prepare, PageRequest};
use data::listing::listing_query;
use data::localization::market_from_headers;
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Instant;

fn diff(path: &str, a: &Value, b: &Value, out: &mut Vec<String>) {
    match (a, b) {
        (Value::Object(x), Value::Object(y)) => {
            for (k, v) in x {
                match y.get(k) {
                    Some(w) => diff(&format!("{path}.{k}"), v, w, out),
                    None => out.push(format!("{path}.{k}: only in TS ({})", short(v))),
                }
            }
            for (k, w) in y {
                if !x.contains_key(k) {
                    out.push(format!("{path}.{k}: only in Rust ({})", short(w)));
                }
            }
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                out.push(format!("{path}: TS has {} items, Rust {}", x.len(), y.len()));
            }
            for (i, (v, w)) in x.iter().zip(y).enumerate() {
                diff(&format!("{path}[{i}]"), v, w, out);
            }
        }
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (x.as_f64().unwrap_or(f64::NAN), y.as_f64().unwrap_or(f64::NAN));
            if (x - y).abs() > 1e-9 * x.abs().max(1.0) {
                out.push(format!("{path}: TS {x} vs Rust {y}"));
            }
        }
        _ if a == b => {}
        _ => out.push(format!("{path}: TS {} vs Rust {}", short(a), short(b))),
    }
}

fn short(v: &Value) -> String {
    let s = v.to_string();
    if s.chars().count() > 120 {
        format!("{}…", s.chars().take(120).collect::<String>())
    } else {
        s
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let args: Vec<String> = std::env::args().collect();
    let dir = args.get(1).ok_or("usage: data_parity <dump dir> [--show n] [--write dir] [--only prefix]")?.clone();
    let flag = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let show: usize = flag("--show").and_then(|s| s.parse().ok()).unwrap_or(6);
    let write = flag("--write");
    let only = flag("--only");
    let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
    if !(url.contains("@localhost:") || url.contains("@127.0.0.1:")) {
        return Err("refusing a database that is not on this machine".into());
    }
    // One pooled connection, as the server gets one per page (its prepared statements kept).
    let mgr = deadpool_postgres::Manager::from_config(
        url.parse::<tokio_postgres::Config>()?,
        tokio_postgres::NoTls,
        deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast },
    );
    let pool = deadpool_postgres::Pool::builder(mgr).max_size(1).build()?;
    let client = pool.get().await?;
    let index: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/cases.json"))?)?;
    let store = uuid::Uuid::parse_str(index["storeId"].as_str().ok_or("storeId")?)?;
    let theme = uuid::Uuid::parse_str(index["themeId"].as_str().ok_or("themeId")?)?;
    let host = index["host"].as_str().unwrap_or("localhost:3100").to_string();
    let headers: Vec<(String, String)> = index["headers"]
        .as_array()
        .map(|a| a.iter().filter_map(|p| Some((p[0].as_str()?.to_lowercase(), p[1].as_str()?.to_string()))).collect())
        .unwrap_or_default();
    let market = market_from_headers(|k| headers.iter().find(|(h, _)| h == k).map(|(_, v)| v.clone()));
    let payment_types: Vec<String> = index["paymentTypes"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        .unwrap_or_default();
    if let Some(w) = &write {
        std::fs::create_dir_all(w)?;
    }
    // type → (cases, equal, ts ms, rust ms)
    let mut by_type: BTreeMap<String, (usize, usize, f64, f64)> = BTreeMap::new();
    let mut failures = 0;
    let mut prepared = None;
    let mut prepare_ms = 0.0;
    for c in index["cases"].as_array().ok_or("cases")? {
        let name = c["name"].as_str().unwrap_or("");
        if only.as_ref().is_some_and(|o| !name.starts_with(o.as_str())) {
            continue;
        }
        let template = c["template"].as_str().unwrap_or("").to_string();
        let listed = template == "collection" || template == "search";
        let req = PageRequest {
            store,
            theme,
            template: template.clone(),
            path: c["path"].as_str().unwrap_or("/").to_string(),
            host: host.clone(),
            origin: format!("http://{host}"),
            market: market.clone(),
            listing: listed.then(|| listing_query(c["listing"].as_str().unwrap_or(""))),
            cart: c["cart"].as_str().and_then(|s| uuid::Uuid::parse_str(s).ok()),
            customer_token: c["customer"].as_str().map(String::from),
            recommend: c["recommend"].as_object().and_then(|r| {
                Some(data::context::Recommend {
                    product: uuid::Uuid::parse_str(r.get("productId")?.as_str()?).ok()?,
                    limit: r.get("limit").and_then(|v| v.as_i64()).unwrap_or(4),
                    intent: r.get("intent").and_then(|v| v.as_str()).unwrap_or("related").to_string(),
                })
            }),
            payment_types: payment_types.clone(),
        };
        // Per store/theme/market data (theme settings, pricing, catalog) is cached by Next outside
        // the timed part of dump.ts too: prepared once per run, like a warm server.
        if prepared.is_none() {
            let t = Instant::now();
            prepared = Some(prepare(&client, &req).await?);
            prepare_ms = t.elapsed().as_secs_f64() * 1000.0;
        }
        let t0 = Instant::now();
        let got = build(&client, &req, prepared.as_ref().unwrap()).await;
        let ms = t0.elapsed().as_secs_f64() * 1000.0;
        let file = c["file"].as_str().unwrap_or("");
        let mut want: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/{file}"))?)?;
        // Next reads cart lines without an order: compare them by line key.
        if let Some(items) = want["cart"]["items"].as_array_mut() {
            items.sort_by(|a, b| a["key"].as_str().cmp(&b["key"].as_str()));
        }
        let kind = name.split('/').next().unwrap_or(name).to_string();
        let e = by_type.entry(kind).or_default();
        e.0 += 1;
        e.2 += c["ms"].as_f64().unwrap_or(0.0);
        e.3 += ms;
        match got {
            Err(err) => {
                failures += 1;
                println!("✗ {name}: Rust failed: {err}");
            }
            Ok(mut got) => {
                if let Some(items) = got["cart"]["items"].as_array_mut() {
                    items.sort_by(|a, b| a["key"].as_str().cmp(&b["key"].as_str()));
                }
                if let Some(w) = &write {
                    std::fs::write(format!("{w}/{file}"), serde_json::to_string_pretty(&got)?)?;
                }
                let mut out = vec![];
                diff("", &want, &got, &mut out);
                if out.is_empty() {
                    e.1 += 1;
                } else {
                    failures += 1;
                    println!("✗ {name}: {} differences", out.len());
                    for d in out.iter().take(show) {
                        println!("    {d}");
                    }
                }
            }
        }
    }
    println!("\n{:<18} {:>6} {:>6} {:>10} {:>10}", "page type", "cases", "equal", "TS ms/ctx", "Rust ms/ctx");
    for (k, (n, eq, ts, rs)) in &by_type {
        println!("{k:<18} {n:>6} {eq:>6} {:>10.1} {:>10.1}", ts / *n as f64, rs / *n as f64);
    }
    let (n, eq, ts, rs) = by_type.values().fold((0, 0, 0.0, 0.0), |a, b| (a.0 + b.0, a.1 + b.1, a.2 + b.2, a.3 + b.3));
    println!("{:<18} {n:>6} {eq:>6} {:>10.1} {:>10.1}", "all", ts / n.max(1) as f64, rs / n.max(1) as f64);
    println!("(Rust store/theme/market data loaded once: {prepare_ms:.1} ms)");
    if failures > 0 {
        std::process::exit(1);
    }
    Ok(())
}
