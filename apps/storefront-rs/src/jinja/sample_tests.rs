//! The engine on real section files: the sample theme (`themes/sample`: the spec's examples and
//! the editor-bench sections in the one-file format), every filter / object rule, errors and
//! limits, converted Shopify sections, and the speed check against the Liquid engine on the
//! editor-bench page (`bench_against_liquid`, run with `--ignored --nocapture` in release).

use super::render::{draw, page_head, section_pass, wrapper};
use super::store::bundle_from_files;
use super::theme::SectionTheme;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::theme::bundle::ThemeBundle;
use crate::liquid::theme::lazy_data::json_value;
use crate::liquid::theme::passes::Complete;
use crate::liquid::theme::render::{liquid_placement, PageRender, SectionInput, SettingValues};
use crate::liquid::value::{Obj, Value as LValue};
use serde_json::{json, Value as Json};
use std::sync::Arc;

/// Every file under `dir`, as (`sections/x.section`, text).
fn files_under(dir: &str) -> Vec<(String, String)> {
    fn walk(root: &std::path::Path, at: &std::path::Path, out: &mut Vec<(String, String)>) {
        let mut entries: Vec<_> = std::fs::read_dir(at).expect("dir").flatten().collect();
        entries.sort_by_key(|e| e.path());
        for e in entries {
            let p = e.path();
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&p).expect("text").replace("\r\n", "\n")));
            }
        }
    }
    let root = std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/themes")).join(dir);
    let mut out = Vec::new();
    walk(&root, &root, &mut out);
    out
}

fn bundle_of(files: Vec<(String, String)>) -> ThemeBundle {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let id = format!("test-theme-{}", N.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let rows = files.into_iter().map(|(p, b)| (p, b, "utf8".to_string(), "sum".to_string())).collect();
    bundle_from_files(&id, "v1", rows, LValue::Null)
}

fn obj(j: Json) -> LValue {
    json_value(&j)
}

fn product(handle: &str, price: f64, compare: f64) -> LValue {
    obj(json!({
        "title": format!("Pad {handle}"), "handle": handle, "url": format!("/products/{handle}"), "vendor": "Yuki Aim",
        "price": price, "compare_at_price": compare,
        "featured_image": {"src": "https://cdn.shopify.com/s/files/1/x/files/pad.webp?v=1", "alt": "A pad"},
        "image": {"src": "https://cdn.shopify.com/s/files/1/x/files/pad.webp?v=1", "alt": "A pad"},
    }))
}

/// Resource settings as the page data would give them (products, collections, menus), colours
/// and pictures as written.
struct Values;

impl SettingValues for Values {
    fn value(&self, t: &str, v: &LValue, _: &LValue) -> Option<LValue> {
        let h = v.as_str().unwrap_or("");
        match t {
            "color" | "image_picker" => Some(v.clone()),
            "product" => Some(product(h, 129900.0, 149900.0)),
            "collection" => {
                let mut o = match obj(json!({"title": "All", "url": format!("/collections/{h}"), "handle": h})) {
                    LValue::Object(o) => o.as_ref().clone(),
                    _ => Obj::new(),
                };
                o.insert("products", LValue::from((0..10).map(|i| product(&format!("p{i}"), 100000.0 + i as f64, 0.0)).collect::<Vec<_>>()));
                Some(LValue::from(o))
            }
            "link_list" => Some(obj(json!({"title": h, "links": [{"title": "Returns", "url": "/pages/returns"}, {"title": "Track", "url": "/pages/track"}]}))),
            _ => None,
        }
    }
}

fn page(bundle: ThemeBundle) -> Arc<PageRender> {
    let mut g = Obj::new();
    g.insert("shop", obj(json!({"name": "Waimers <Shop>"})));
    g.insert("cart", obj(json!({"item_count": 2})));
    g.insert("collections", obj(json!([{"title": "Glass pads", "url": "/collections/glass", "image": "https://cdn.shopify.com/s/files/1/x/files/c.webp"}, {"title": "Mice", "url": "/collections/mice"}])));
    g.insert("linklists", obj(json!({"main": {"links": [{"title": "Home", "url": "/"}]}})));
    let rt = ThemeRuntime { locale: bundle.locale.clone(), currency: "INR".into(), ..Default::default() };
    Arc::new(PageRender::new(Arc::new(bundle), g, Some(Arc::new(rt)), Arc::new(Values)))
}

fn place(page: &PageRender, props: Json, index: usize) -> (SectionInput, LValue) {
    let p = json_value(&props);
    (liquid_placement(&page.bundle, &p, "template", index), p)
}

fn theme_of(page: &PageRender) -> Arc<SectionTheme> {
    super::theme::for_bundle(&page.bundle).expect("has sections")
}

fn render(page: &Arc<PageRender>, props: Json) -> String {
    let (s, p) = place(page, props, 0);
    section_pass(page, &theme_of(page), &s, &p).unwrap_or_else(|e| panic!("render: {e}"))
}

/// A one-off theme: our marker, a locale and the given files.
fn tiny(files: &[(&str, &str)]) -> Arc<PageRender> {
    let mut all = vec![
        ("config/theme.json".to_string(), "{\"format\":\"section\"}".to_string()),
        ("locales/en.json".to_string(), "{\"a\":{\"b\":\"Bee\",\"x_html\":\"<b>X</b>\"},\"n\":\"{{ count }} items\"}".to_string()),
    ];
    all.extend(files.iter().map(|(p, t)| (p.to_string(), t.to_string())));
    page(bundle_of(all))
}

fn one(body: &str, settings: &str, props: Json) -> String {
    let src = format!("---\nname: T\nsettings:\n{settings}---\n{body}");
    let p = tiny(&[("sections/t.section", &src)]);
    let mut props = props;
    props["sectionType"] = json!("t");
    render(&p, props)
}

#[test]
fn sample_theme_parses_and_compiles() {
    let p = page(bundle_of(files_under("sample")));
    let t = theme_of(&p);
    assert_eq!(t.sections.len(), 10);
    assert!(t.problems.is_empty(), "{:?}", t.problems);
    for (k, d) in &t.sections {
        assert!(d.broken.is_none(), "{k}: {:?}", d.broken);
    }
    assert!(super::render::is_section_theme(&p.bundle));
    assert_eq!(p.bundle.locale.as_str(), None);
}

#[test]
fn spec_hero_escapes_and_reads_pickers() {
    let p = page(bundle_of(files_under("sample")));
    let html = render(
        &p,
        json!({"sectionType": "hero", "heading": "<b>Tom & \"Jerry's\"</b> / 七殺", "image": "https://cdn.shopify.com/s/files/1/x/files/h.webp?v=2",
               "button": {"url": "shopify://collections/glass", "label": "Shop"}, "align": "left", "subheading": ""}),
    );
    assert!(html.contains("<h1>&lt;b&gt;Tom &amp; &#34;Jerry&#39;s&#34;&lt;/b&gt; / 七殺</h1>"), "{html}");
    assert!(html.contains("hero--left") && html.contains("--hero-height: 600px"), "{html}");
    // A URL that is not one of the shop's pictures is used as it is (Liquid `image_url` does the same).
    assert!(html.contains("src=\"https://cdn.shopify.com/s/files/1/x/files/h.webp?v=2\""), "{html}");
    assert!(html.contains("<a class=\"btn\" href=\"/collections/glass\">Shop</a>"), "{html}");
    assert!(!html.contains("<p>"), "empty subheading prints nothing: {html}");
    // trim_blocks + lstrip_blocks: no line is left holding only spaces.
    assert!(!html.lines().any(|l| !l.is_empty() && l.trim().is_empty()), "{html:?}");
}

#[test]
fn spec_product_grid_parts_money_and_first() {
    let p = page(bundle_of(files_under("sample")));
    let html = render(&p, json!({"sectionType": "product-grid", "collection": "all", "count": 3, "featured": "mouse"}));
    assert_eq!(html.matches("class=\"card\"").count(), 4, "featured + 3: {html}");
    assert!(html.contains("<div class=\"grid__featured\">"), "{html}");
    assert!(html.contains("Pad mouse") && html.contains("1,299") && html.contains("<s>"), "{html}");
    assert!(html.contains("style=\"--columns: 4\""), "{html}");
}

#[test]
fn spec_faq_blocks_attrs_loop_and_t() {
    let p = page(bundle_of(files_under("sample")));
    let html = render(
        &p,
        json!({"sectionType": "faq", "blocks": [
            {"id": "q1", "type": "question", "settings": {"title": "Delivery?", "answer": "<p>2 days</p>"}},
            {"id": "q2", "type": "question", "settings": {"title": "Returns?"}},
            {"id": "q3", "type": "question", "disabled": true, "settings": {"title": "Hidden"}}
        ]}),
    );
    assert!(html.contains("<details data-block-id=\"q1\" open>"), "{html}");
    assert!(html.contains("<details data-block-id=\"q2\" >"), "{html}");
    assert!(html.contains("<p>2 days</p>"), "richtext is not escaped: {html}");
    assert!(html.contains("<p>2 to 5 working days.</p>"), "block default: {html}");
    assert!(!html.contains("Hidden"));
    assert!(html.contains("Still stuck? Write to us."), "{html}");
}

#[test]
fn sample_header_footer_globals_menus_and_dates() {
    let p = page(bundle_of(files_under("sample")));
    let html = render(&p, json!({"sectionType": "header", "blocks": [{"id": "l1", "type": "link", "settings": {"label": "Glass", "url": "/collections/glass"}}]}));
    assert!(html.contains(">Waimers &lt;Shop&gt;</a>"), "shop.name when logo_text is blank: {html}");
    assert!(html.contains("<a href=\"/collections/glass\" data-block-id=\"l1\">Glass</a>"), "{html}");
    assert!(html.contains("Cart (2)"), "{html}");
    let footer = render(&p, json!({"sectionType": "footer", "blocks": [{"id": "c1", "type": "column", "settings": {"title": "Help", "menu": "footer"}}]}));
    assert!(footer.contains("<li><a href=\"/pages/returns\">Returns</a></li>"), "{footer}");
    let year = chrono::Utc::now().format("%Y").to_string();
    assert!(footer.contains(&format!("&copy; {year} Waimers")), "{footer}");
    assert!(p.trace().cart, "the header reads the cart: not cacheable for every shopper");
}

#[test]
fn sample_editor_bench_sections() {
    let p = page(bundle_of(files_under("sample")));
    let grid = render(&p, json!({"sectionType": "featured-products", "collection": "all", "limit": 5}));
    assert_eq!(grid.matches("class=\"card\"").count(), 5);
    assert!(grid.contains("loading=\"lazy\"") && grid.contains("loading=\"eager\""));
    let rte = render(&p, json!({"sectionType": "rich-text"}));
    assert!(rte.contains("Genuine gear from the brands pros use.<br />\nFast shipping across India &amp; easy"), "{rte}");
    assert!(rte.contains("&#34;cash on delivery&#34;"), "{rte}");
    let cols = render(&p, json!({"sectionType": "collection-list", "limit": 1, "uppercase": true}));
    assert!(cols.contains("GLASS PADS") && !cols.contains("Mice"), "{cols}");
}

#[test]
fn filters_run_the_liquid_code() {
    let html = one(
        "{{ title | upcase }}|{{ title.upcase() }}|{{ 129900 | money }}|{{ price.money() }}|{{ title | handleize }}|{{ title | truncate(5) }}|{{ \"a b&c\" | url_encode }}|{{ title | json }}",
        "  title: text = \"Hello World\"\n  price: number = 50000\n",
        json!({}),
    );
    let parts: Vec<&str> = html.split('|').collect();
    assert_eq!(parts[0], "HELLO WORLD");
    assert_eq!(parts[1], "HELLO WORLD");
    assert!(parts[2].contains("1,299"), "{html}");
    assert!(parts[3].contains("500"), "{html}");
    assert_eq!(parts[4], "hello-world");
    assert_eq!(parts[5], "He...");
    assert_eq!(parts[6], "a+b%26c");
    assert_eq!(parts[7], "\"Hello World\"", "json is safe: {html}");
}

#[test]
fn jinja_builtins_keep_their_meaning() {
    let html = one("{{ items | join(\", \") }}|{{ items | length }}|{{ missing | default(\"none\") }}|{{ 3.7 | round | int }}|{{ \"x\" | upper }}", "", json!({}));
    assert_eq!(html, "|0|none|4|X");
}

#[test]
fn liquid_tests_blank_empty_nil() {
    let html = one(
        "{% if a is blank %}A{% endif %}{% if b is blank %}B{% endif %}{% if c is empty %}C{% endif %}{% if d is nil %}D{% endif %}{% if heading is not blank %}H{% endif %}{% if none_list is empty %}E{% endif %}",
        "  a: text = \"   \"\n  b: checkbox = false\n  c: text\n  heading: text = \"x\"\n",
        json!({"c": ""}),
    );
    assert_eq!(html, "ABCDH");
}

#[test]
fn t_words_and_placeholders() {
    let html = one("{{ t(\"a.b\") }}|{{ t(\"a.missing\") }}|{{ t(\"a.x_html\") }}|{{ t(\"n\", count=3) }}", "", json!({}));
    assert_eq!(html, "Bee|a.missing|<b>X</b>|3 items");
}

#[test]
fn undefined_is_forgiving_and_numbers_print_like_liquid() {
    let html = one("[{{ nothing.deep.deeper }}][{{ 1.5 + 1 }}][{{ 10 / 4 }}][{{ n }}]", "  n: number = 600\n", json!({}));
    assert_eq!(html, "[][2.5][2.5][600]");
}

#[test]
fn links_images_and_pickers_when_empty() {
    let html = one(
        "{% if image %}I{% endif %}{% if button %}B{% endif %}{% if product %}P{% endif %}|{{ button }}|{{ button.label }}",
        "  image: image\n  button: link\n  product: product\n",
        json!({"button": "/pages/x"}),
    );
    assert_eq!(html, "B|/pages/x|");
}

#[test]
fn includes_with_and_nested_parts() {
    let p = tiny(&[
        ("parts/outer.part", "<o>{% include \"inner\" with it.name %}</o>"),
        ("parts/inner.part", "<i>{{ it }}</i>"),
        ("sections/s.section", "---\nname: S\n---\n{% for x in [{\"name\": \"a<\"}, {\"name\": \"b\"}] %}\n{% include \"outer\" with x %}\n{% endfor %}"),
    ]);
    // A line holding only the include leaves no new line (trim_blocks), as any tag line.
    assert_eq!(render(&p, json!({"sectionType": "s"})), "<o><i>a&lt;</i></o><o><i>b</i></o>");
}

#[test]
fn broken_sections_say_file_and_line() {
    let p = tiny(&[("sections/bad.section", "---\nname: Bad\nsettings:\n  a: text\n---\n<p>ok</p>\n{% if %}\n")]);
    let t = theme_of(&p);
    let why = t.sections["bad"].broken.clone().expect("broken");
    assert!(why.starts_with("sections/bad.section:7:"), "{why}");
    let (s, props) = place(&p, json!({"sectionType": "bad"}), 0);
    let out = tokio::runtime::Builder::new_current_thread().build().unwrap().block_on(super::render::section_complete(&p, &t, &s, &props, &Complete));
    assert!(out.html.starts_with("<!-- section bad could not render: sections/bad.section:7:"), "{}", out.html);
    assert!(out.trace.failed && p.trace().failed);
    // A runtime error points at its line too.
    let q = tiny(&[("sections/r.section", "---\nname: R\n---\nline one\n{{ 1 + [] }}")]);
    let (s, props) = place(&q, json!({"sectionType": "r"}), 0);
    let e = section_pass(&q, &theme_of(&q), &s, &props).unwrap_err().to_string();
    assert!(e.contains("sections/r.section:5:"), "{e}");
}

#[test]
fn a_runaway_loop_runs_out_of_fuel() {
    let p = tiny(&[("sections/loop.section", "---\nname: L\n---\n{% for i in range(100000) %}{% for j in range(1000) %}{% endfor %}{% endfor %}")]);
    let (s, props) = place(&p, json!({"sectionType": "loop"}), 0);
    let started = std::time::Instant::now();
    let e = section_pass(&p, &theme_of(&p), &s, &props).unwrap_err().to_string();
    assert!(e.contains("fuel"), "{e}");
    assert!(started.elapsed().as_secs() < 5);
}

#[test]
fn front_matter_problems_never_take_the_page_down() {
    let p = tiny(&[("sections/odd.section", "---\nname: Odd\nsettings:\n  a: picture\n  b: text = \"B\"\n---\n[{{ a }}{{ b }}]")]);
    let t = theme_of(&p);
    assert_eq!(t.problems.len(), 1);
    assert!(t.problems[0].1.message.contains("\"picture\" is not a setting type"));
    assert_eq!(render(&p, json!({"sectionType": "odd", "a": "x"})), "[B]");
}

#[test]
fn page_head_and_wrappers() {
    let p = page(bundle_of(files_under("sample")));
    let t = theme_of(&p);
    let head = page_head(&p.bundle, &t, &["hero", "faq", "hero", "nope"]);
    assert!(head.starts_with(&format!("<link rel=\"stylesheet\" href=\"/theme-assets/{}/theme.css?v=sum\">", p.bundle.theme_id)), "{head}");
    assert_eq!(head.matches(".s-hero .hero{").count(), 1, "{head}");
    assert!(head.contains(".s-faq details{") && head.contains("@media (max-width: 48rem){.s-hero .hero__text{"), "{head}");
    let shopify = ("section".to_string(), "shopify-section-x".to_string(), "shopify-section".to_string());
    assert_eq!(wrapper(&p.bundle, shopify.clone(), "x", "s-hero"), ("div".into(), "section-x".into(), "s-hero".into()));
    let converted = page(bundle_of(vec![("sections/a.section".into(), "---\nname: A\n---\nA".into())]));
    assert_eq!(wrapper(&converted.bundle, shopify, "x", "s-a"), ("section".into(), "shopify-section-x".into(), "shopify-section s-a".into()));
}

#[test]
fn converted_sections_are_typed_by_the_shopify_schema() {
    let liquid = "<p>{{ section.settings.heading }}</p>{% schema %}{\"name\":\"C\",\"settings\":[{\"id\":\"heading\",\"type\":\"text\",\"default\":\"From schema\"},{\"id\":\"link\",\"type\":\"url\"},{\"id\":\"pic\",\"type\":\"image_picker\"}],\"blocks\":[{\"type\":\"row\",\"settings\":[{\"id\":\"t\",\"type\":\"text\",\"default\":\"R\"}]}]}{% endschema %}";
    let jinja = "---\nname: C\nsettings:\n  heading: text\n---\n<p>{{ heading }}|{{ link }}|{{ section.settings.heading }}|{{ section.id }}</p>{% for b in blocks %}<i {{ b.attrs }}>{{ b.t }}{{ b.settings.t }}</i>{% endfor %}";
    let p = page(bundle_of(vec![("sections/c.liquid".into(), liquid.into()), ("sections/c.section".into(), jinja.into())]));
    let html = render(&p, json!({"sectionType": "c", "link": "shopify://products/mouse", "blocks": [{"id": "b1", "type": "row", "settings": {}}]}));
    assert_eq!(html, "<p>From schema|/products/mouse|From schema|template--29000000000000__section</p><i data-block-id=\"b1\">RR</i>".replace("29000000000000", &html[html.find("template--").unwrap() + 10..html.find("__").unwrap()]));
}

#[test]
fn draw_picks_one_file_sections_only() {
    let liquid_only = page(bundle_of(vec![("sections/l.liquid".into(), "L{% schema %}{\"name\":\"L\"}{% endschema %}".into())]));
    let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
    let (s, props) = place(&liquid_only, json!({"sectionType": "l"}), 0);
    assert!(rt.block_on(draw(&liquid_only, &s, &props, "template", &Complete)).is_none());
    let p = page(bundle_of(files_under("sample")));
    let (s, props) = place(&p, json!({"sectionType": "rich-text"}), 0);
    let ((tag, id, class), out) = rt.block_on(draw(&p, &s, &props, "template", &Complete)).expect("drawn");
    assert_eq!((tag.as_str(), class.as_str()), ("div", "s-rich-text"));
    assert!(id.starts_with("section-template--"));
    assert!(out.html.contains("Why Waimers") && !out.trace.failed);
}

// ---------------------------------------------------------------------------------------------
// Speed: the editor-bench page (6 sections, 12 product cards) in both engines, same data, same
// settings, through each engine's real section path (`PageRender::render_section_result` and
// `section_pass`). The `.section` files sit next to the `.liquid` ones, so the MiniJinja side
// is typed by the same Shopify schemas (the converted-theme path) and must print the same bytes.

fn bench_page() -> (Arc<PageRender>, Vec<(SectionInput, LValue)>) {
    let mut files = files_under("bench");
    let fixture: Json = serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../editor-bench/data/fixture.json")).unwrap()).unwrap();
    files.push(("locales/en.default.json".into(), std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../editor-bench/themes/locale.json")).unwrap()));
    let bundle = bundle_of(files);
    let mut g = Obj::new();
    g.insert("shop", json_value(&fixture["store"]));
    g.insert("products", json_value(&fixture["products"]));
    g.insert("collections", json_value(&fixture["collections"]));
    let rt = ThemeRuntime { locale: bundle.locale.clone(), currency: "INR".into(), ..Default::default() };
    let page = Arc::new(PageRender::new(Arc::new(bundle), g, Some(Arc::new(rt)), Arc::new(Values)));
    let mut sections = Vec::new();
    for (i, kind) in ["header", "hero", "product-grid", "collection-list", "rich-text", "footer"].iter().enumerate() {
        // Each section's preset blocks, as the editor would add them.
        let schema = crate::liquid::theme::bundle::schema_of(page.bundle.sections.get(*kind)).cloned().unwrap_or(LValue::Null);
        let blocks = crate::liquid::context::read_property(&crate::liquid::context::read_property(&crate::liquid::context::read_property(&schema, &LValue::from("presets")), &LValue::Num(0.0)), &LValue::from("blocks"));
        let mut props = Obj::new();
        props.insert("sectionType", LValue::from(*kind));
        props.insert("id", LValue::from(format!("LiquidSection-{kind}")));
        let list: Vec<LValue> = crate::liquid::value::to_array(&blocks)
            .into_iter()
            .enumerate()
            .map(|(n, b)| {
                let mut o = match b {
                    LValue::Object(o) => o.as_ref().clone(),
                    _ => Obj::new(),
                };
                o.insert("id", LValue::from(format!("{kind}-{n}")));
                LValue::from(o)
            })
            .collect();
        props.insert("blocks", LValue::from(list));
        let props = LValue::from(props);
        sections.push((liquid_placement(&page.bundle, &props, "template", i), props));
    }
    (page, sections)
}

#[test]
fn bench_page_is_byte_equal_to_liquid() {
    let (page, sections) = bench_page();
    let theme = theme_of(&page);
    for (s, props) in &sections {
        let liquid = page.render_section_result(s).map(|r| r.html).unwrap_or_else(|e| panic!("liquid {}: {e}", s.kind));
        let jinja = section_pass(&page, &theme, s, props).unwrap_or_else(|e| panic!("jinja {}: {e}", s.kind));
        // The Liquid copies print their `{% stylesheet %}` inline; the `.section` CSS goes to the head.
        let liquid = match liquid.rfind("<style>") {
            Some(at) => liquid[..at].trim_end().to_string(),
            None => liquid.trim_end().to_string(),
        };
        assert_eq!(jinja.trim_end(), liquid, "section {}", s.kind);
    }
}

fn median_us(n: usize, f: &dyn Fn()) -> (f64, f64) {
    for _ in 0..(n / 10).max(20) {
        f();
    }
    let mut runs: Vec<f64> = (0..n)
        .map(|_| {
            let t = std::time::Instant::now();
            f();
            t.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    runs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    (runs[n / 2], runs[n * 95 / 100])
}

#[test]
#[ignore]
fn bench_against_liquid() {
    let n: usize = std::env::var("BENCH_N").ok().and_then(|v| v.parse().ok()).unwrap_or(2000);
    // A fresh page per measurement: one page's renders share a 6 s time budget.
    let (page, sections) = bench_page();
    let (lp, lp95) = median_us(n, &|| {
        for (s, _) in &sections {
            std::hint::black_box(page.render_section_result(s).unwrap());
        }
    });
    let (page, sections) = bench_page();
    let theme = theme_of(&page);
    let (jp, jp95) = median_us(n, &|| {
        for (s, p) in &sections {
            std::hint::black_box(section_pass(&page, &theme, s, p).unwrap());
        }
    });
    let (page, sections) = bench_page();
    let (lg, lg95) = median_us(n, &|| {
        std::hint::black_box(page.render_section_result(&sections[2].0).unwrap());
    });
    let (page, sections) = bench_page();
    let theme = theme_of(&page);
    let (jg, jg95) = median_us(n, &|| {
        std::hint::black_box(section_pass(&page, &theme, &sections[2].0, &sections[2].1).unwrap());
    });
    // The same sections as plain one-file sections (no `.liquid` next to them: typed by the
    // front matter, the path an own theme takes).
    let (page, sections) = bench_page();
    let own: Vec<(String, String)> = page.bundle.text_files().filter(|(p, _)| !p.ends_with(".liquid")).map(|(p, t)| (p.to_string(), t.to_string())).collect();
    let own_page = Arc::new(PageRender::new(Arc::new(bundle_of(own)), page.globals.clone(), page.runtime.clone(), Arc::new(Values)));
    let own_theme = theme_of(&own_page);
    let own_secs: Vec<(SectionInput, LValue)> = sections.iter().enumerate().map(|(i, (_, p))| (liquid_placement(&own_page.bundle, p, "template", i), p.clone())).collect();
    let (op, op95) = median_us(n, &|| {
        for (s, p) in &own_secs {
            std::hint::black_box(section_pass(&own_page, &own_theme, s, p).unwrap());
        }
    });
    // Cold: a new theme version (engine built, every template parsed) and the page drawn once.
    let (page, sections) = bench_page();
    let files: Vec<(String, String)> = page.bundle.text_files().map(|(p, t)| (p.to_string(), t.to_string())).collect();
    let (lc, _) = median_us(200, &|| {
        let fresh = Arc::new(PageRender::new(Arc::new(bundle_of(files.clone())), page.globals.clone(), page.runtime.clone(), Arc::new(Values)));
        for (s, _) in &sections {
            std::hint::black_box(fresh.render_section_result(s).unwrap());
        }
    });
    let (jc, _) = median_us(200, &|| {
        let fresh = Arc::new(PageRender::new(Arc::new(bundle_of(files.clone())), page.globals.clone(), page.runtime.clone(), Arc::new(Values)));
        let th = SectionTheme::build(&fresh.bundle.theme_id, "cold", fresh.bundle.text_files().map(|(p, t)| (p, &**t)));
        for (s, p) in &sections {
            std::hint::black_box(section_pass(&fresh, &th, s, p).unwrap());
        }
    });
    println!("BENCH n={n} (median µs, p95 in brackets)");
    println!("warm page   liquid {lp:.1} ({lp95:.1})  minijinja {jp:.1} ({jp95:.1})  x{:.2}", lp / jp);
    println!("own theme   minijinja {op:.1} ({op95:.1})  x{:.2} against liquid", lp / op);
    println!("one section liquid {lg:.1} ({lg95:.1})  minijinja {jg:.1} ({jg95:.1})  x{:.2}", lg / jg);
    println!("cold page   liquid {lc:.1}  minijinja {jc:.1}  x{:.2}", lc / jc);
}

/// A drop that is a list for Liquid (like `collections`): `for`, `length`, `.first(n)` and names.
struct ListDrop;

impl crate::liquid::value::Drop for ListDrop {
    fn get(&self, key: &str) -> LValue {
        match key {
            "glass" => obj(json!({"title": "Glass pads"})),
            _ => LValue::Undefined,
        }
    }
    fn value_of(&self) -> Option<LValue> {
        Some(obj(json!([{"title": "A"}, {"title": "B"}, {"title": "C"}])))
    }
    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
}

#[test]
fn list_drops_are_lists() {
    let src = "---\nname: L\n---\n{% for c in things.first(2) %}{{ c.title }}{% endfor %}|{% for c in things %}{{ loop.index }}{% endfor %}|{{ things | length }}|{{ things.glass.title }}|{{ things[-1].title }}";
    let mut bundle = bundle_of(vec![("sections/l.section".into(), src.into())]);
    bundle.locale = LValue::Null;
    let p = page(bundle);
    let mut g = p.globals.clone();
    g.insert("things", LValue::Drop(Arc::new(ListDrop)));
    let p = Arc::new(PageRender::new(p.bundle.clone(), g, p.runtime.clone(), Arc::new(Values)));
    assert_eq!(render(&p, json!({"sectionType": "l"})), "AB|123|3|Glass pads|C");
}

// Where MiniJinja spends its time: each editor-bench section alone, then one operation at a time
// (a property read, `money`, `t`, `image.size`) over the 12 products, in both engines.
//   cargo test --release --bin storefront-rs jinja::sample_tests::bench_parts -- --ignored --nocapture
#[test]
#[ignore]
fn bench_parts() {
    let n: usize = std::env::var("BENCH_N").ok().and_then(|v| v.parse().ok()).unwrap_or(2000);
    let (page, sections) = bench_page();
    let theme = theme_of(&page);
    for (s, p) in &sections {
        let (l, _) = median_us(n, &|| {
            std::hint::black_box(page.render_section_result(s).unwrap());
        });
        let (j, _) = median_us(n, &|| {
            std::hint::black_box(section_pass(&page, &theme, s, p).unwrap());
        });
        println!("section {:<16} liquid {l:>7.1}  minijinja {j:>7.1}  x{:.2}", s.kind, l / j);
        let (so, _) = median_us(n, &|| {
            std::hint::black_box(page.section_object(s));
        });
        let (sf, _) = median_us(n, &|| {
            std::hint::black_box(page.section_object_filled(s).unwrap());
        });
        let (sg, _) = median_us(n, &|| {
            std::hint::black_box(page.shared_globals());
        });
        println!("   section_object {so:.1}  filled {sf:.1}  globals {sg:.2}");
    }
    let ops: [(&str, &str, &str); 11] = [
        ("nothing", "x", "x"),
        ("include x12", "{% for product in products %}{% render 'c' %}{% endfor %}", "{% for product in products %}{% include \"c\" %}{% endfor %}"),
        ("include+prop x12", "{% for product in products %}{% render 'd', product: product %}{% endfor %}", "{% for product in products %}{% include \"d\" %}{% endfor %}"),
        ("empty loop", "{% for product in products %}.{% endfor %}", "{% for product in products %}.{% endfor %}"),
        ("product.title", "{% for product in products %}{{ product.title }}{% endfor %}", "{% for product in products %}{{ product.title }}{% endfor %}"),
        ("product.handle x5", "{% for product in products %}{{ product.handle }}{{ product.handle }}{{ product.handle }}{{ product.handle }}{{ product.handle }}{% endfor %}", "{% for product in products %}{{ product.handle }}{{ product.handle }}{{ product.handle }}{{ product.handle }}{{ product.handle }}{% endfor %}"),
        ("if compare > price", "{% for product in products %}{% if product.compare_at_price > product.price %}x{% endif %}{% endfor %}", "{% for product in products %}{% if product.compare_at_price > product.price %}x{% endif %}{% endfor %}"),
        ("money", "{% for product in products %}{{ product.price | money }}{% endfor %}", "{% for product in products %}{{ product.price | money }}{% endfor %}"),
        ("t", "{% for product in products %}{{ 'products.product.sale' | t }}{% endfor %}", "{% for product in products %}{{ t(\"products.product.sale\") }}{% endfor %}"),
        ("image size", "{% for product in products %}{{ product.image | image_url: width: 600 }}{% endfor %}", "{% for product in products %}{{ product.image.size(600) }}{% endfor %}"),
        ("include card", "", ""),
    ];
    for (name, lsrc, jsrc) in ops {
        if lsrc.is_empty() {
            continue;
        }
        let mut lfiles: Vec<(String, String)> = page.bundle.text_files().map(|(p, t)| (p.to_string(), t.to_string())).filter(|(p, _)| p.starts_with("locales/") || p.starts_with("config/") || p.starts_with("layout/")).collect();
        let mut jfiles = lfiles.clone();
        lfiles.push(("snippets/c.liquid".into(), ".".into()));
        lfiles.push(("snippets/d.liquid".into(), "{{ product.title }}".into()));
        jfiles.push(("parts/c.part".into(), ".".into()));
        jfiles.push(("parts/d.part".into(), "{{ product.title }}".into()));
        lfiles.push(("sections/op.liquid".into(), format!("{lsrc}{{% schema %}}{{\"name\":\"op\"}}{{% endschema %}}")));
        jfiles.push(("sections/op.section".into(), format!("---\nname: op\n---\n{jsrc}")));
        let lp = Arc::new(PageRender::new(Arc::new(bundle_of(lfiles)), page.globals.clone(), page.runtime.clone(), Arc::new(Values)));
        let jp = Arc::new(PageRender::new(Arc::new(bundle_of(jfiles)), page.globals.clone(), page.runtime.clone(), Arc::new(Values)));
        let props = LValue::from({
            let mut o = Obj::new();
            o.insert("sectionType", LValue::from("op"));
            o.insert("id", LValue::from("op-1"));
            o
        });
        let ls = liquid_placement(&lp.bundle, &props, "template", 0);
        let js = liquid_placement(&jp.bundle, &props, "template", 0);
        let jt = theme_of(&jp);
        let lout = lp.render_section_result(&ls).unwrap().html;
        let jout = section_pass(&jp, &jt, &js, &props).unwrap();
        assert_eq!(jout.trim(), lout.trim(), "{name}");
        let (l, _) = median_us(n, &|| {
            std::hint::black_box(lp.render_section_result(&ls).unwrap());
        });
        let (j, _) = median_us(n, &|| {
            std::hint::black_box(section_pass(&jp, &jt, &js, &props).unwrap());
        });
        println!("op {name:<20} liquid {l:>7.1}  minijinja {j:>7.1}  x{:.2}", l / j);
    }
}
