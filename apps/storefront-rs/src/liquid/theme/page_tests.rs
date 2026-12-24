//! A page's renders end to end: resource settings loaded over passes, the page budget, the
//! customer/cart/clock trace, fonts and honest srcsets on the outermost render.

use super::bundle::{build_theme_bundle, ThemeBundleInput};
use super::passes::{FillError, PassData, RenderBudget, RenderTrace, MAX_PASSES, PAGE_TIME};
use super::render::{google_fonts_href, PageRender, SectionInput};
use super::settings::tests::FakeData;
use super::settings::DataSettingValues;
use crate::liquid::drops::font::FontDrop;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::srcset::honest_srcsets;
use crate::liquid::value::{Obj, Value};
use indexmap::IndexMap;
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

impl PassData for FakeData {
    fn missing(&self) -> bool {
        FakeData::missing(self)
    }
    fn fill(&self) -> Pin<Box<dyn Future<Output = Result<(), FillError>> + Send + '_>> {
        Box::pin(async move {
            FakeData::fill(self);
            Ok(())
        })
    }
}

const FEATURED: &str = r#"<p>{{ section.settings.product.title | default: 'none' }}|{{ section.settings.font.family }}{{ section.settings.font | font_face }}</p>
{% schema %}{"name":"Featured","settings":[{"type":"product","id":"product","default":"mouse"},{"type":"font_picker","id":"font","default":"inter_n7"}]}{% endschema %}"#;

static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn page(files: &[(&str, &str)], data: Arc<FakeData>) -> Arc<PageRender> {
    let mut text_files = IndexMap::new();
    for (k, v) in files {
        text_files.insert(k.to_string(), v.to_string());
    }
    let bundle = Arc::new(build_theme_bundle(ThemeBundleInput {
        // Engines are cached per theme id + version: one id per test page.
        theme_id: format!("page-test-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst)),
        version: "1".into(),
        text_files,
        asset_checksums: HashMap::new(),
        settings: Value::from(Obj::new()),
    }));
    let mut globals = Obj::new();
    globals.insert("customer", Value::Null);
    globals.insert("cart", Value::from(Obj::new()));
    Arc::new(PageRender::new(
        bundle,
        globals,
        Some(Arc::new(ThemeRuntime::default()) as Arc<dyn std::any::Any + Send + Sync>),
        Arc::new(DataSettingValues::new(data)),
    ))
}

fn section(kind: &str) -> SectionInput {
    SectionInput { id: "s1".into(), kind: kind.into(), location: "template".into(), ..Default::default() }
}

fn block_on<F: Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(f)
}

#[test]
fn section_loads_its_product_over_passes() {
    let data = Arc::new(FakeData { known: vec!["product:mouse"], ..Default::default() });
    let p = page(&[("sections/featured.liquid", FEATURED)], data.clone());
    // One pass alone: the product is not loaded yet.
    assert!(p.render_section(&section("featured")).starts_with("<p>none|Inter"));
    let out = block_on(p.render_section_complete(&section("featured"), &*data));
    assert_eq!(out.html.trim_end(), "<p>product mouse|Inter</p>");
    assert_eq!(*data.fills.lock().unwrap(), 1);
    assert_eq!(out.trace, RenderTrace::default());
    // The font the section asked for reaches the layout's fonts.
    assert_eq!(p.fonts(), vec![FontDrop::new("inter_n7")]);
    assert_eq!(google_fonts_href(&p.fonts()).unwrap(), "https://fonts.googleapis.com/css2?family=Inter:wght@700&display=swap");
}

#[test]
fn a_product_not_in_the_store_reads_nil_after_one_fill() {
    let data = Arc::new(FakeData::default());
    let p = page(&[("sections/featured.liquid", FEATURED)], data.clone());
    let out = block_on(p.render_section_complete(&section("featured"), &*data));
    assert!(out.html.starts_with("<p>none|"));
    assert!(!out.trace.failed);
}

/// Data that never settles: each pass asks for a new product.
struct Endless(std::sync::Mutex<usize>);
impl PassData for Endless {
    fn missing(&self) -> bool {
        true
    }
    fn fill(&self) -> Pin<Box<dyn Future<Output = Result<(), FillError>> + Send + '_>> {
        Box::pin(async move {
            *self.0.lock().unwrap() += 1;
            Ok(())
        })
    }
}

#[test]
fn passes_run_out_and_the_render_is_marked_failed() {
    let p = page(&[("sections/featured.liquid", FEATURED)], Arc::new(FakeData::default()));
    let endless = Endless(std::sync::Mutex::new(0));
    let out = block_on(p.render_section_complete(&section("featured"), &endless));
    assert!(out.html.starts_with("<p>none|"), "renders with what it has");
    assert!(out.trace.failed);
    assert_eq!(*endless.0.lock().unwrap(), MAX_PASSES);
    assert!(p.trace().failed);
}

#[test]
fn customer_cart_and_clock_reads_are_traced() {
    let files = [
        ("sections/who.liquid", "{% if customer %}hi {{ customer.first_name }}{% endif %}"),
        ("sections/cart.liquid", "{{ cart.item_count }}"),
        ("sections/clock.liquid", "{{ 'now' | date: '%Y' | size }}"),
        ("sections/plain.liquid", "{% for customer in (1..2) %}{{ customer }}{% endfor %}"),
    ];
    let data = Arc::new(FakeData::default());
    let p = page(&files, data.clone());
    let t = |kind: &str| block_on(p.render_section_complete(&section(kind), &*data)).trace;
    assert_eq!(t("plain"), RenderTrace::default(), "a loop variable named customer is not the global");
    assert_eq!(t("who"), RenderTrace { customer: true, ..Default::default() });
    assert_eq!(t("cart"), RenderTrace { cart: true, ..Default::default() });
    assert_eq!(t("clock"), RenderTrace { clock: true, ..Default::default() });
    assert_eq!(p.trace(), RenderTrace { customer: true, cart: true, clock: true, failed: false });
    // A snippet reading `customer` counts too (globals reach `render`).
    let p2 = page(&[("sections/s.liquid", "{% render 'x' %}"), ("snippets/x.liquid", "{{ customer.email }}")], data.clone());
    assert!(block_on(p2.render_section_complete(&section("s"), &*data)).trace.customer);
}

#[test]
fn page_budget_stops_further_renders() {
    let data = Arc::new(FakeData::default());
    let p = page(&[("sections/featured.liquid", FEATURED)], data.clone());
    p.budget.add(PAGE_TIME);
    let out = block_on(p.render_section_complete(&section("featured"), &*data));
    assert_eq!(out.html, "<!-- section featured could not render -->");
    assert!(out.trace.failed);
    // A fresh page has its own budget.
    assert!(RenderBudget::new().spent() < Duration::from_millis(1));
}

#[test]
fn outermost_render_gets_honest_srcsets() {
    let raw = r#"<img srcset="/s/media/a-w640.webp 100w, /s/media/a-w320.webp 999w">"#;
    let p = page(&[("sections/img.liquid", raw)], Arc::new(FakeData::default()));
    let html = p.render_section(&section("img"));
    assert_ne!(html, raw);
    assert_eq!(html, honest_srcsets(raw));
    assert!(html.contains("a-w320.webp 320w"));
}
