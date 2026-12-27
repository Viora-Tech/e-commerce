//! `storefront-rs convert-theme <store> <theme> [--out <dir>]`: converts a theme, checks every
//! section on the store's real pages, writes the converted files and a report to a scratch
//! folder (never to the theme), and prints the coverage. Read-only on the database (every query
//! runs in a `begin read only` transaction).
//!
//! `--write` is the background job instead (`job.rs`): the sections that passed are written into
//! the theme. `--rollback <section>` puts one section back on its Liquid file.

use super::check::{check_theme, first_diff, placement, props_default, render_both, variations, Case, Outcome};
use super::convert::{convert_theme, ThemeConversion};
use super::pagectx::{page_cx, PageCx};
use crate::liquid::theme::store::load_theme_bundle;
use crate::pages::data::db::Tx;
use crate::pages::routes::{kind_of, Kind};
use crate::AnyErr;
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use uuid::Uuid;

/// Pages sampled per template + suffix.
const PAGES_PER_TEMPLATE: i64 = 3;
/// Saved placements compared per section (variations come on top, on the first one).
const MAX_PLACEMENTS: usize = 12;

struct Placement {
    path: String,
    props: Json,
    location: String,
    index: usize,
}

async fn handles(tx: &Tx<'_>, table: &str, suffix: &str) -> Result<Vec<String>, AnyErr> {
    let sql = match table {
        "product" => "select handle from product where coalesce(template_suffix, '') = $1 order by updated_at desc limit $2",
        "collection" => "select handle from collection where coalesce(template_suffix, '') = $1 order by updated_at desc limit $2",
        "page" => "select handle from page where coalesce(template_suffix, '') = $1 and published_at is not null order by updated_at desc limit $2",
        "blog" => "select handle from blog where coalesce(template_suffix, '') = $1 limit $2",
        _ => "select b.handle || '/' || a.handle from article a join blog b on b.id = a.blog_id where coalesce(a.template_suffix, '') = $1 limit $2",
    };
    Ok(tx.query(sql, &[&suffix, &PAGES_PER_TEMPLATE]).await?.iter().map(|r| r.get::<_, String>(0)).collect())
}

fn page_path(template: &str, handle: &str) -> String {
    match template {
        "product" => format!("/products/{handle}"),
        "collection" => format!("/collections/{handle}"),
        "page" => format!("/pages/{handle}"),
        "blog" => format!("/blogs/{handle}"),
        _ => format!("/blogs/{handle}"),
    }
}

fn items(sections: &Json) -> Vec<Json> {
    sections
        .get("content")
        .and_then(Json::as_array)
        .map(|a| {
            a.iter()
                .filter(|i| i.get("type").and_then(Json::as_str) == Some("LiquidSection") && i.pointer("/props/_hidden") != Some(&Json::Bool(true)))
                .cloned()
                .collect()
        })
        .unwrap_or_default()
}

pub async fn run(args: &[String]) -> Result<(), AnyErr> {
    let store = Uuid::parse_str(args.first().ok_or("usage: storefront-rs convert-theme <store-id> <theme-id> [--out <dir>]")?)?;
    let theme = Uuid::parse_str(args.get(1).ok_or("missing <theme-id>")?)?;
    let out_dir: PathBuf = match args.iter().position(|a| a == "--out") {
        Some(i) => args.get(i + 1).map(PathBuf::from).ok_or("--out needs a folder")?,
        None => std::env::temp_dir().join("koomerce-theme-convert").join(theme.to_string()),
    };
    let only: Option<String> = args.iter().position(|a| a == "--only").and_then(|i| args.get(i + 1).cloned());
    let url = std::env::var("DATABASE_URL").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "postgres://app:app@localhost:5432/commerce".into());
    let cfg: tokio_postgres::Config = url.parse()?;
    let mgr = deadpool_postgres::Manager::from_config(cfg, tokio_postgres::NoTls, deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast });
    let pool = deadpool_postgres::Pool::builder(mgr).max_size(2).build()?;
    let client = pool.get().await?;
    if let Some(kind) = args.iter().position(|a| a == "--rollback").and_then(|i| args.get(i + 1)) {
        let gone = super::job::rollback_section(&client, store, theme, kind).await?;
        println!("{}", json!({ "theme": theme.to_string(), "rolled_back": kind, "row_deleted": gone }));
        return Ok(());
    }
    if args.iter().any(|a| a == "--write") {
        return write_job(&client, store, theme).await;
    }
    let tx = Tx::begin(&client, store, None).await?;
    let result = run_in(&tx, &client, store, theme, &out_dir, only.as_deref()).await;
    tx.end().await;
    result
}

/// `--write`: the background job (`job.rs`): check, then switch the sections that passed in the
/// theme itself, only if the theme did not change meanwhile. Prints one JSON line.
async fn write_job(client: &deadpool_postgres::Client, store: Uuid, theme: Uuid) -> Result<(), AnyErr> {
    // Version, rollbacks and the check in one read-only store transaction (row-level security
    // needs the store set, and they then see the same theme).
    let tx = Tx::begin(client, store, None).await?;
    let read = async {
        let Some(version) = super::job::theme_version(&tx, theme).await? else { return Err::<_, AnyErr>("not an imported Liquid theme".into()) };
        let rolled = super::job::rolled_back(&tx, theme).await?;
        let checked = check_all(&tx, client, store, theme, None).await?;
        Ok((version, rolled, checked))
    }
    .await;
    tx.end().await;
    let (version, rolled, checked) = read?;
    let plan = super::job::plan(&checked, theme, &version, &rolled);
    let applied = super::job::apply(client, store, theme, &plan).await?;
    println!(
        "{}",
        json!({
            "theme": theme.to_string(),
            "version": version,
            "stale": applied.stale,
            "sections_converted": plan.report["sections_converted"],
            "sections_total": plan.report["sections_total"],
            "written": applied.written.len(),
            "unchanged": applied.unchanged.len(),
            "removed": applied.removed,
            "kept_edited": applied.kept_edited,
            "seconds": checked.seconds,
        })
    );
    Ok(())
}

/// What one check run found: the conversion, each tried section's outcome, the pages it used.
pub struct Checked {
    pub name: String,
    pub conv: ThemeConversion,
    pub outcomes: BTreeMap<String, Outcome>,
    pub pages: BTreeSet<String>,
    /// Section → (Liquid HTML, MiniJinja HTML) of its first difference.
    pub diffs: BTreeMap<String, (String, String)>,
    pub seconds: f64,
}

impl Checked {
    /// A section's status (`converted` / `kept`) and why it is kept.
    pub fn status(&self, kind: &str) -> (&'static str, Vec<String>) {
        let blocked = self.conv.blocked.get(kind).cloned().unwrap_or_default();
        if !blocked.is_empty() {
            return ("kept", blocked);
        }
        match self.outcomes.get(kind) {
            Some(o) if o.first_diff.is_some() => ("kept", vec!["output-differs".into()]),
            Some(o) if o.compared == 0 => ("kept", vec!["no-evidence".into()]),
            Some(_) => ("converted", vec![]),
            None => ("kept", vec!["not-checked".into()]),
        }
    }

    /// The sections that print exactly what their Liquid file prints, in name order.
    pub fn converted(&self) -> Vec<String> {
        self.conv.sections.keys().filter(|k| self.status(k).0 == "converted").cloned().collect()
    }

    /// Every part the converted sections use.
    pub fn parts_needed(&self) -> BTreeSet<String> {
        self.converted().iter().flat_map(|k| self.conv.uses.get(k).cloned().unwrap_or_default()).collect()
    }

    /// The report (`report.json`, and the theme's `config/koomerce-convert.json`).
    pub fn report(&self, theme: Uuid, only: Option<&str>) -> Json {
        let mut rows_out: Vec<Json> = Vec::new();
        let mut reasons: BTreeMap<String, usize> = BTreeMap::new();
        let (mut converted, mut total) = (0usize, 0usize);
        for (kind, s) in &self.conv.sections {
            if only.is_some_and(|o| o != kind) {
                continue;
            }
            total += 1;
            let (status, why) = self.status(kind);
            let out = self.outcomes.get(kind);
            if status == "converted" {
                converted += 1;
            }
            for r in &why {
                *reasons.entry(reason_code(r)).or_default() += 1;
            }
            rows_out.push(json!({
                "section": kind,
                "status": status,
                "reasons": why,
                "uses_parts": self.conv.uses.get(kind),
                "compared": out.map(|o| o.compared),
                "equal": out.map(|o| o.equal),
                "skipped_liquid_failed": out.map(|o| o.skipped),
                "first_diff": out.and_then(|o| o.first_diff.clone()),
                "front_matter_problems": s.front_matter_problems,
                "relaid_texts": s.conv.relaid,
            }));
        }
        let parts_ok = self.conv.parts.values().filter(|p| p.conv.reasons.is_empty()).count();
        let mut part_reasons: BTreeMap<String, usize> = BTreeMap::new();
        for p in self.conv.parts.values() {
            for r in &p.conv.reasons {
                *part_reasons.entry(reason_code(r)).or_default() += 1;
            }
        }
        let mut top: Vec<(String, usize)> = reasons.into_iter().collect();
        top.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        let mut top_parts: Vec<(String, usize)> = part_reasons.into_iter().collect();
        top_parts.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        json!({
            "theme": theme.to_string(),
            "name": self.name,
            "sections_total": total,
            "sections_converted": converted,
            "coverage_percent": if total == 0 { 0.0 } else { (converted as f64 * 1000.0 / total as f64).round() / 10.0 },
            "parts_total": self.conv.parts.len(),
            "parts_converted": parts_ok,
            "pages_used": self.pages,
            "top_reasons": top.iter().take(25).map(|(r, n)| json!([r, n])).collect::<Vec<_>>(),
            "top_part_reasons": top_parts.iter().take(25).map(|(r, n)| json!([r, n])).collect::<Vec<_>>(),
            "seconds": self.seconds,
            "sections": rows_out,
        })
    }
}

/// Converts the theme and checks every section that converted on the store's real pages
/// (read-only: `tx` is a `begin read only` transaction).
pub async fn check_all(tx: &Tx<'_>, client: &deadpool_postgres::Client, store: Uuid, theme: Uuid, only: Option<&str>) -> Result<Checked, AnyErr> {
    let Some(bundle) = load_theme_bundle(&***client, theme).await? else { return Err("not an imported Liquid theme".into()) };
    let name: String = tx.query("select name from theme where id = $1", &[&theme]).await?.first().map(|r| r.get(0)).unwrap_or_default();
    let apps: Option<Json> = tx.query("select apps from store where id = $1", &[&store]).await?.first().and_then(|r| r.get(0));
    let forms = crate::pages::render::islands::Apps::parse(apps.as_ref()).installed.iter().any(|a| a == "forms");
    let started = std::time::Instant::now();
    let conv = convert_theme(&bundle);

    // Where each section is placed: template + suffix → sampled pages; header/footer on home and
    // the first product; sections placed nowhere on home with their defaults.
    let mut placements: BTreeMap<String, Vec<Placement>> = BTreeMap::new();
    let rows = tx.query("select template, coalesce(suffix, ''), sections from theme_template where theme_id = $1 order by template, suffix", &[&theme]).await?;
    let mut first_product: Option<String> = None;
    let mut groups: Vec<(String, Json)> = Vec::new();
    for r in &rows {
        let (template, suffix, sections): (String, String, Json) = (r.get(0), r.get(1), r.get(2));
        let paths: Vec<String> = match template.as_str() {
            "header" | "footer" => {
                groups.push((template.clone(), sections));
                continue;
            }
            "home" => vec!["/".into()],
            "product" | "collection" | "page" | "blog" | "article" => handles(tx, &template, &suffix).await?.iter().map(|h| page_path(&template, h)).collect(),
            _ => vec!["/".into()],
        };
        if template == "product" && first_product.is_none() {
            first_product = paths.first().cloned();
        }
        for path in paths {
            for (i, item) in items(&sections).into_iter().enumerate() {
                let Some(kind) = item.pointer("/props/sectionType").and_then(Json::as_str).map(str::to_string) else { continue };
                let props = item.get("props").cloned().unwrap_or(Json::Null);
                placements.entry(kind).or_default().push(Placement { path: path.clone(), props, location: "template".into(), index: i });
            }
        }
    }
    for (group, sections) in &groups {
        let location = format!("{group}-group");
        for path in std::iter::once("/".to_string()).chain(first_product.clone()) {
            for (i, item) in items(sections).into_iter().enumerate() {
                let Some(kind) = item.pointer("/props/sectionType").and_then(Json::as_str).map(str::to_string) else { continue };
                let props = item.get("props").cloned().unwrap_or(Json::Null);
                placements.entry(kind).or_default().push(Placement { path: path.clone(), props, location: location.clone(), index: i });
            }
        }
    }
    for kind in conv.sections.keys() {
        placements.entry(kind.clone()).or_insert_with(|| vec![Placement { path: "/".into(), props: props_default(kind), location: "template".into(), index: 0 }]);
    }

    // Sections that can be tried, and the one section theme they render from.
    let try_sections: Vec<String> = conv.blocked.iter().filter(|(k, v)| v.is_empty() && only.is_none_or(|o| o == k.as_str())).map(|(k, _)| k.clone()).collect();
    let stheme = check_theme(&conv, &bundle.theme_id, &try_sections);

    // Page contexts, built once each.
    let mut pages: Vec<PageCx> = Vec::new();
    let mut page_index: BTreeMap<String, Option<usize>> = BTreeMap::new();
    let mut outcomes: BTreeMap<String, Outcome> = BTreeMap::new();
    let mut diffs: BTreeMap<String, (String, String)> = BTreeMap::new();
    for kind in &try_sections {
        let mut outcome = Outcome::default();
        if let Some(def) = stheme.sections.get(kind).and_then(|d| d.broken.clone()) {
            outcome.first_diff = Some(format!("does not compile: {def}"));
            outcomes.insert(kind.clone(), outcome);
            continue;
        }
        let list = placements.get(kind).map(Vec::as_slice).unwrap_or(&[]);
        let mut cases: Vec<Case> = Vec::new();
        for p in list.iter().take(MAX_PLACEMENTS) {
            let idx = match page_index.get(&p.path) {
                Some(i) => *i,
                None => {
                    let k = kind_of(&p.path).unwrap_or(Kind::Home);
                    let cx = page_cx(tx, &bundle, &k, &p.path, "https://www.waimers.in", forms).await?;
                    let i = cx.map(|c| {
                        pages.push(c);
                        pages.len() - 1
                    });
                    page_index.insert(p.path.clone(), i);
                    i
                }
            };
            if let Some(page) = idx {
                cases.push(Case { page, props: p.props.clone(), location: p.location.clone(), index: p.index, label: format!("saved on {}", p.path) });
            }
        }
        let vars = variations(&conv.sections[kind].schema);
        'cases: for (ci, case) in cases.iter().enumerate() {
            let pc = &pages[case.page];
            let extra: Vec<Option<&(String, crate::liquid::value::Obj, bool)>> =
                if ci == 0 { std::iter::once(None).chain(vars.iter().map(Some)).collect() } else { vec![None] };
            for ex in extra {
                let section = placement(pc, case, ex);
                match render_both(tx, pc, &stheme, &section).await {
                    None => outcome.skipped += 1,
                    Some((liquid, jinja)) => {
                        outcome.compared += 1;
                        let label = match ex {
                            Some((l, _, _)) => format!("{} + {l}", case.label),
                            None => case.label.clone(),
                        };
                        match jinja {
                            Ok(j) if j == liquid => outcome.equal += 1,
                            Ok(j) => {
                                outcome.first_diff = Some(format!("{label}: {}", first_diff(&liquid, &j)));
                                diffs.insert(kind.clone(), (liquid, j));
                                break 'cases;
                            }
                            Err(e) => {
                                outcome.first_diff = Some(format!("{label}: jinja error: {e}"));
                                break 'cases;
                            }
                        }
                    }
                }
            }
        }
        outcomes.insert(kind.clone(), outcome);
    }

    let pages = pages.iter().map(|p| p.path.clone()).collect();
    Ok(Checked { name, conv, outcomes, pages, diffs, seconds: started.elapsed().as_secs_f64() })
}

async fn run_in(tx: &Tx<'_>, client: &deadpool_postgres::Client, store: Uuid, theme: Uuid, out_dir: &PathBuf, only: Option<&str>) -> Result<(), AnyErr> {
    let checked = check_all(tx, client, store, theme, only).await?;
    for (kind, (liquid, jinja)) in &checked.diffs {
        let dir = out_dir.join("diffs");
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join(format!("{kind}.liquid.html")), liquid);
        let _ = std::fs::write(dir.join(format!("{kind}.jinja.html")), jinja);
        let _ = std::fs::write(dir.join(format!("{kind}.section")), &checked.conv.sections[kind].text);
    }
    let sections_dir = out_dir.join("sections");
    let parts_dir = out_dir.join("parts");
    std::fs::create_dir_all(&sections_dir)?;
    std::fs::create_dir_all(&parts_dir)?;
    for kind in checked.converted() {
        if only.is_none_or(|o| o == kind) {
            std::fs::write(sections_dir.join(format!("{kind}.section")), &checked.conv.sections[&kind].text)?;
        }
    }
    for (name, p) in &checked.conv.parts {
        if p.conv.reasons.is_empty() {
            std::fs::write(parts_dir.join(format!("{name}.part")), &p.text)?;
        }
    }
    let report = checked.report(theme, only);
    std::fs::write(out_dir.join("report.json"), serde_json::to_string_pretty(&report)?)?;
    println!(
        "{}: {}/{} sections converted ({}%), {}/{} parts; report {}",
        checked.name,
        report["sections_converted"],
        report["sections_total"],
        report["coverage_percent"],
        report["parts_converted"],
        report["parts_total"],
        out_dir.join("report.json").display()
    );
    for r in report["top_reasons"].as_array().into_iter().flatten().take(15) {
        println!("  {:>3}  {}", r[1], r[0].as_str().unwrap_or(""));
    }
    Ok(())
}

/// The reason without its names (`tag:paginate` stays, `variable-name:x` → `variable-name`).
pub fn reason_code(r: &str) -> String {
    let r = r.strip_prefix("part:").map(|rest| rest.split_once(':').map(|(_, x)| x).unwrap_or(rest)).unwrap_or(r);
    let mut parts = r.splitn(2, ':');
    let head = parts.next().unwrap_or("");
    let rest = parts.next();
    match head {
        "tag" | "unknown-filter" | "filter-clash" | "forloop" => format!("{head}:{}", rest.unwrap_or("")),
        h if h.starts_with("forloop.") => h.to_string(),
        _ => head.to_string(),
    }
}
