//! The benchmark: the same page rendered N times by each engine, four ways.
//!
//! - setup:   a new engine with its helpers and the shared data (no template read yet)
//! - cold:    setup + parse every template + render the whole page (a cache miss)
//! - warm:    templates already parsed, render the whole page (normal page view)
//! - section: templates already parsed, render only the product grid (one setting changed
//!            in the editor: the editor re-renders that section only)
//!
//! Every timed loop starts with warm-up rounds that are not counted. Memory comes from the
//! counting allocator (`alloc.rs`): heap a ready engine keeps, peak extra heap while rendering
//! the page, allocations per page render.

use crate::alloc;
use crate::jin::JinjaSide;
use crate::liq::LiquidSide;
use crate::theme::Theme;
use serde::Serialize;
use serde_json::Value as Json;
use std::hint::black_box;
use std::time::Instant;

#[derive(Serialize, Clone, Debug)]
pub struct Stat {
    pub median_us: f64,
    pub p95_us: f64,
    pub per_sec: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct EngineResult {
    pub name: String,
    pub setup: Stat,
    pub cold: Stat,
    pub warm: Stat,
    pub section: Stat,
    /// Heap a ready engine keeps (templates parsed, snippets cached), bytes.
    pub retained_bytes: usize,
    /// Highest extra heap while rendering the page warm, bytes.
    pub peak_render_bytes: usize,
    pub allocs_per_page: usize,
    pub html_bytes: usize,
}

#[derive(Serialize, Clone, Debug)]
pub struct Report {
    pub n: usize,
    pub liquid: EngineResult,
    pub jinja: EngineResult,
    pub outputs_match: bool,
    pub first_difference: Option<String>,
}

fn measure(n: usize, mut f: impl FnMut()) -> Stat {
    for _ in 0..(n / 10).max(20) {
        f();
    }
    let mut t = Vec::with_capacity(n);
    for _ in 0..n {
        let a = Instant::now();
        f();
        t.push(a.elapsed().as_nanos() as f64 / 1000.0);
    }
    t.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let median = t[n / 2];
    let p95 = t[(n * 95 / 100).min(n - 1)];
    Stat { median_us: median, p95_us: p95, per_sec: 1_000_000.0 / median }
}

/// The product grid instance of the page (the heaviest section).
fn grid(page: &Json) -> Json {
    page.as_array().and_then(|a| a.iter().find(|s| s["type"] == "product-grid")).cloned().unwrap_or(Json::Null)
}

pub fn first_difference(a: &str, b: &str) -> Option<String> {
    if a == b {
        return None;
    }
    let i = a.bytes().zip(b.bytes()).take_while(|(x, y)| x == y).count();
    let start = a[..i].char_indices().rev().nth(60).map(|(j, _)| j).unwrap_or(0);
    let cut = |s: &str| {
        let end = s.char_indices().map(|(j, _)| j).find(|&j| j >= (i + 60).min(s.len())).unwrap_or(s.len());
        s.get(start..end).unwrap_or("").to_string()
    };
    Some(format!("byte {i}:\n  liquid: {:?}\n  jinja:  {:?}", cut(a), cut(b)))
}

macro_rules! engine_result {
    ($name:expr, $side:ty, $theme:expr, $page:expr, $n:expr) => {{
        let (theme, page, n) = ($theme, $page, $n);
        let sec = grid(page);
        let setup = measure(n, || {
            black_box(<$side>::setup(theme));
        });
        let cold = measure(n, || {
            let side = <$side>::new(theme).expect("templates");
            black_box(side.render_page(page).expect("render"));
        });
        let before = alloc::current();
        let side = <$side>::new(theme).expect("templates");
        let html = side.render_page(page).expect("render");
        let retained_bytes = alloc::current().saturating_sub(before + html.capacity());
        let warm = measure(n, || {
            black_box(side.render_page(page).expect("render"));
        });
        let section = measure(n, || {
            black_box(side.render_section(&sec).expect("render"));
        });
        let c0 = alloc::count();
        black_box(side.render_page(page).expect("render"));
        let allocs_per_page = alloc::count() - c0;
        alloc::reset_peak();
        let base = alloc::current();
        for _ in 0..50 {
            black_box(side.render_page(page).expect("render"));
        }
        let peak_render_bytes = alloc::peak().saturating_sub(base);
        (
            EngineResult {
                name: $name.into(),
                setup,
                cold,
                warm,
                section,
                retained_bytes,
                peak_render_bytes,
                allocs_per_page,
                html_bytes: html.len(),
            },
            html,
        )
    }};
}

pub fn run(theme: &Theme, page: &Json, n: usize) -> Report {
    let n = n.max(20);
    let (liquid, a) = engine_result!("Liquid (our Rust engine)", LiquidSide, theme, page, n);
    let (jinja, b) = engine_result!("MiniJinja 3.1", JinjaSide, theme, page, n);
    let first = first_difference(&a, &b);
    Report { n, liquid, jinja, outputs_match: first.is_none(), first_difference: first }
}

fn kb(b: usize) -> String {
    format!("{:.1} KB", b as f64 / 1024.0)
}

/// The table the CLI prints (same numbers as the web page's table).
pub fn table(r: &Report) -> String {
    let (l, j) = (&r.liquid, &r.jinja);
    let mut s = format!("Renders per test: {}   outputs match: {}\n\n", r.n, if r.outputs_match { "YES (byte-equal)" } else { "NO" });
    s += &format!("{:<38} {:>22} {:>22} {:>14}\n", "test", "Liquid", "MiniJinja", "MiniJinja is");
    let row = |name: &str, a: &Stat, b: &Stat| {
        format!(
            "{:<38} {:>22} {:>22} {:>14}\n",
            name,
            format!("{:.1} µs (p95 {:.1})", a.median_us, a.p95_us),
            format!("{:.1} µs (p95 {:.1})", b.median_us, b.p95_us),
            format!("{:.2}x faster", a.median_us / b.median_us)
        )
    };
    s += &row("setup (engine + data, nothing parsed)", &l.setup, &j.setup);
    s += &row("cold (setup + parse + render page)", &l.cold, &j.cold);
    s += &row("warm (render whole page)", &l.warm, &j.warm);
    s += &row("one section (product grid)", &l.section, &j.section);
    s += &format!("{:<38} {:>22} {:>22}\n", "warm pages per second (1 core)", format!("{:.0}", l.warm.per_sec), format!("{:.0}", j.warm.per_sec));
    s += &format!("{:<38} {:>22} {:>22}\n", "section renders per second", format!("{:.0}", l.section.per_sec), format!("{:.0}", j.section.per_sec));
    s += &format!("{:<38} {:>22} {:>22}\n", "memory kept by a ready engine", kb(l.retained_bytes), kb(j.retained_bytes));
    s += &format!("{:<38} {:>22} {:>22}\n", "peak extra memory while rendering", kb(l.peak_render_bytes), kb(j.peak_render_bytes));
    s += &format!("{:<38} {:>22} {:>22}\n", "allocations per page render", l.allocs_per_page, j.allocs_per_page);
    s += &format!("{:<38} {:>22} {:>22}\n", "page HTML size", kb(l.html_bytes), kb(j.html_bytes));
    if let Some(d) = &r.first_difference {
        s += &format!("\nFIRST DIFFERENCE at {d}\n");
    }
    s
}
