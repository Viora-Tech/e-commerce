//! editor-bench: a tiny theme editor that renders the same Waimers-like home page with our Rust
//! Liquid engine and with MiniJinja, times both, and checks they give byte-equal HTML.
//!
//!   cargo run --release              → editor on http://localhost:4700 (/liquid, /jinja)
//!   cargo run --release -- bench [N] → the benchmark table (N renders per test, default 1000)
//!   cargo run --release -- check     → every setting varied, both outputs compared
//!   cargo run --release -- html      → writes both pages to target dir files and diffs them
//!
//! Our Liquid engine is compiled from `apps/storefront-rs/src` as it is (no copy, no change):
//! the `#[path]` modules below are the same files the storefront builds.
#![allow(dead_code, unused_imports, unused_variables, unused_mut, unused_assignments)]

#[path = "../../storefront-rs/src/liquid/mod.rs"]
mod liquid;
/// Only the page-data part of `storefront-rs`'s `pages` (the Liquid drops read its types);
/// `pages::render` needs the whole server.
mod pages {
    #[path = "../../../storefront-rs/src/pages/data/mod.rs"]
    pub mod data;
}
#[path = "../../storefront-rs/src/rich.rs"]
mod rich;
/// `storefront-rs` declares this at its crate root; its `pages` module uses it.
pub type AnyErr = Box<dyn std::error::Error + Send + Sync>;

mod alloc;
mod bench;
mod jin;
mod liq;
mod server;
mod theme;

#[global_allocator]
static GLOBAL: alloc::Counting = alloc::Counting;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let theme = match theme::Theme::load() {
        Ok(t) => t,
        Err(e) => {
            eprintln!("theme: {e}");
            std::process::exit(1);
        }
    };
    let page = theme.default_page();
    match args.first().map(String::as_str) {
        Some("bench") => {
            let n = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(1000);
            if cfg!(debug_assertions) {
                eprintln!("warning: debug build; use --release for real numbers");
            }
            let r = bench::run(&theme, &page, n);
            print!("{}", bench::table(&r));
            if !r.outputs_match {
                std::process::exit(2);
            }
        }
        Some("check") => {
            let (ok, total, fails) = check(&theme, &page);
            println!("{ok}/{total} setting variations give byte-equal HTML");
            for f in &fails {
                println!("  {f}");
            }
            if ok != total {
                std::process::exit(2);
            }
        }
        Some("html") => {
            let l = liq::LiquidSide::new(&theme).and_then(|s| s.render_page(&page));
            let j = jin::JinjaSide::new(&theme).and_then(|s| s.render_page(&page));
            match (l, j) {
                (Ok(l), Ok(j)) => {
                    std::fs::write("page.liquid.html", &l).ok();
                    std::fs::write("page.jinja.html", &j).ok();
                    match bench::first_difference(&l, &j) {
                        None => println!("outputs match ({} bytes); wrote page.liquid.html and page.jinja.html", l.len()),
                        Some(d) => {
                            println!("DIFFER at {d}");
                            std::process::exit(2);
                        }
                    }
                }
                (l, j) => {
                    eprintln!("liquid: {:?}\njinja: {:?}", l.err(), j.err());
                    std::process::exit(1);
                }
            }
        }
        _ => {
            let port = std::env::var("PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(4700u16);
            server::serve(theme, page, port);
        }
    }
}

/// Varies every setting of every section (each select option, checkbox flipped, number ends,
/// text with HTML characters, quotes, `/`, non-Latin letters, blank), plus each section hidden,
/// and compares the two engines' whole pages byte for byte.
fn check(theme: &theme::Theme, page: &serde_json::Value) -> (usize, usize, Vec<String>) {
    use serde_json::{json, Value};
    let l = liq::LiquidSide::new(theme).expect("liquid");
    let j = jin::JinjaSide::new(theme).expect("jinja");
    let texts = ["A & B <i>\"quoted\" 'single'</i> / ü 七殺", "", "line one\nline two\r\nline three", "  spaced  "];
    let mut pages: Vec<(String, Value)> = vec![("defaults".into(), page.clone())];
    for (si, sec) in page.as_array().unwrap().iter().enumerate() {
        let kind = sec["type"].as_str().unwrap();
        let schema = &theme.liquid.section(kind).unwrap().schema;
        for s in &schema.settings {
            let values: Vec<Value> = match s.kind.as_str() {
                "checkbox" => vec![json!(!s.default.as_bool().unwrap_or(false))],
                "select" => s.options.iter().map(|o| json!(o)).collect(),
                "number" => vec![json!(s.min.unwrap_or(0.0) as i64), json!(s.max.unwrap_or(9999.0) as i64), json!(0), json!(7)],
                "color" => vec![json!("#123abc")],
                _ => texts.iter().map(|t| json!(t)).collect(),
            };
            for v in values {
                let mut p = page.clone();
                p[si]["settings"][&s.id] = v.clone();
                pages.push((format!("{kind}.{} = {v}", s.id), p));
            }
        }
        for (bi, b) in sec["blocks"].as_array().into_iter().flatten().enumerate() {
            for k in b["settings"].as_object().unwrap().keys() {
                let mut p = page.clone();
                p[si]["blocks"][bi]["settings"][k] = json!(texts[0]);
                pages.push((format!("{kind} block {bi}.{k} = tricky text"), p));
            }
        }
        let mut p = page.clone();
        p[si]["hidden"] = json!(true);
        pages.push((format!("{kind} hidden"), p));
    }
    let mut fails = Vec::new();
    for (name, p) in &pages {
        match (l.render_page(p), j.render_page(p)) {
            (Ok(a), Ok(b)) => {
                if let Some(d) = bench::first_difference(&a, &b) {
                    fails.push(format!("{name}: {d}"));
                }
            }
            (a, b) => fails.push(format!("{name}: error liquid={:?} jinja={:?}", a.err(), b.err())),
        }
    }
    (pages.len() - fails.len(), pages.len(), fails)
}
