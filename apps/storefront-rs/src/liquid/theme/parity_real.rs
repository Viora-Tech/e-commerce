//! Parity on REAL page data: the store's theme sections and probe sections rendered with the
//! Rust page data (`pages::data`) and the lazy resource drops (`liquid::drops`), against what the
//! TypeScript path printed with its real drops (`tools/liquid_parity/real-data.ts` writes
//! `real.theme.json`):
//!
//!   LIQUID_PARITY_DIR=<out> cargo test --release parity_real -- --nocapture
//!
//! Needs the local database (`DATABASE_URL`, default the local `app` login; any other host is
//! refused). Read-only: every page is one store transaction, never committed. Skips when the
//! variable or the file is missing. The plain globals (`shop`, `request`, `routes`, `cart`...)
//! come from `pages::data::context::build` (checked by tools/data_parity); the drop globals,
//! `settings` and the page's own resource are built here, as the page renderer builds them.

use super::bundle::{build_theme_bundle, ThemeBundleInput};
use super::lazy_data::{json_value, CacheFill, LazySettingData};
use super::passes::PassData;
use super::render::{BlockInput, PageRender, SectionInput};
use super::schema::{field, field_str};
use super::settings::{theme_settings_value, DataSettingValues};
use super::theme_cards::ThemeCardSection;
use crate::liquid::drops::globals::{resource_globals, LiquidDrops, PageResource};
use crate::liquid::json::parse_json;
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::*;
use crate::pages::data::cache::DataCache;
use crate::pages::data::context::{build, prepare, PageRequest};
use crate::pages::data::db::Tx;
use crate::pages::data::listing::listing_query;
use crate::pages::data::products::collection_list;
use crate::pages::data::LazyData;
use indexmap::IndexMap;
use std::collections::HashMap;
use std::sync::Arc;

fn obj(v: Option<&Value>) -> Obj {
    match v {
        Some(Value::Object(o)) => o.as_ref().clone(),
        _ => Obj::new(),
    }
}

fn blocks_of(v: Option<&Value>) -> Vec<BlockInput> {
    let Some(Value::Array(a)) = v else { return Vec::new() };
    a.iter()
        .map(|b| BlockInput {
            id: field_str(b, "id").unwrap_or("").into(),
            kind: field_str(b, "type").unwrap_or("").into(),
            settings: obj(field(b, "settings")),
            disabled: matches!(field(b, "disabled"), Some(Value::Bool(true))),
            is_static: matches!(field(b, "static"), Some(Value::Bool(true))),
            blocks: blocks_of(field(b, "blocks")),
        })
        .collect()
}

fn section_of(v: &Value) -> SectionInput {
    SectionInput {
        id: field_str(v, "id").unwrap_or("").into(),
        kind: field_str(v, "type").unwrap_or("").into(),
        settings: obj(field(v, "settings")),
        blocks: blocks_of(field(v, "blocks")),
        location: field_str(v, "location").unwrap_or("template").into(),
        index: field(v, "index").map(to_number).unwrap_or(0.0) as usize,
    }
}

fn first_diff(a: &str, b: &str) -> String {
    let (ac, bc): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let i = ac.iter().zip(bc.iter()).take_while(|(x, y)| x == y).count();
    let from = i.saturating_sub(60);
    let ts: String = ac[from..(i + 80).min(ac.len())].iter().collect();
    let rs: String = bc[from..(i + 80).min(bc.len())].iter().collect();
    format!("at char {i}: ts={ts:?} rs={rs:?}")
}

/// One page's globals and render, the way the Rust page renderer builds them.
async fn page_render(
    tx: &Tx<'_>,
    cache: &Arc<DataCache>,
    bundle: &Arc<super::bundle::ThemeBundle>,
    base: &serde_json::Value,
    runtime: Arc<ThemeRuntime>,
    template: &str,
    path: &str,
) -> Arc<PageRender> {
    let data: Arc<dyn LazyData> = cache.clone();
    let fill = CacheFill { cache, tx };
    let set = Arc::new(LazySettingData::with_drops(data.clone(), Arc::new(LiquidDrops::new(data.clone()))));
    let values = Arc::new(DataSettingValues::new(set));
    let groups = match &bundle.settings_schema {
        Value::Array(a) => a.as_ref().clone(),
        _ => Vec::new(),
    };
    let theme_values = obj(Some(&bundle.settings));
    let mut settings = theme_settings_value(&groups, &theme_values, &*values);
    if fill.missing() {
        fill.fill().await.expect("fill");
        settings = theme_settings_value(&groups, &theme_values, &*values);
    }
    let mut g = Obj::new();
    if let serde_json::Value::Object(m) = base {
        for (k, v) in m {
            g.insert(k.as_str(), json_value(v));
        }
    }
    g.insert("settings", settings);
    let empty = Vec::new();
    let listing = (template == "collection" || template == "search").then_some(&empty);
    let page = PageResource { template, path, listing };
    let list = cache.collection_list.clone();
    let res = resource_globals(&page, data.clone(), list, &fill).await;
    for (k, v) in res.iter() {
        if &**k == "shop_metafields" {
            let mut shop = obj(g.get("shop"));
            shop.insert("metafields", v.clone());
            shop.insert("metaobjects", res.get("metaobjects").cloned().unwrap_or_default());
            g.insert("shop", Value::from(shop));
        } else {
            g.insert(k.clone(), v.clone());
        }
    }
    Arc::new(PageRender::new(bundle.clone(), g, Some(runtime as Arc<dyn std::any::Any + Send + Sync>), values))
}

#[test]
fn parity_real() {
    let Ok(dir) = std::env::var("LIQUID_PARITY_DIR") else { return };
    let path = format!("{dir}/real.theme.json");
    let Ok(text) = std::fs::read_to_string(&path) else {
        println!("PARITY real: no {path}, skipped");
        return;
    };
    let url = std::env::var("DATABASE_URL").unwrap_or_else(|_| "postgres://app:app@localhost:5432/commerce".into());
    assert!(url.contains("@localhost:") || url.contains("@127.0.0.1:"), "local database only");
    let corpus = parse_json(&text).expect("json");
    let raw: serde_json::Value = serde_json::from_str(&text).expect("json");
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
        let mgr = deadpool_postgres::Manager::from_config(
            url.parse::<tokio_postgres::Config>().unwrap(),
            tokio_postgres::NoTls,
            deadpool_postgres::ManagerConfig { recycling_method: deadpool_postgres::RecyclingMethod::Fast },
        );
        let pool = deadpool_postgres::Pool::builder(mgr).max_size(1).build().unwrap();
        let client = pool.get().await.unwrap();
        let store = uuid::Uuid::parse_str(raw["storeId"].as_str().unwrap()).unwrap();
        let theme = uuid::Uuid::parse_str(raw["themeId"].as_str().unwrap()).unwrap();
        let host = raw["host"].as_str().unwrap_or("localhost:3100").to_string();
        let payment_types: Vec<String> =
            raw["paymentTypes"].as_array().map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
        let mut text_files = IndexMap::new();
        for (k, v) in obj(field(&corpus, "files")).iter() {
            text_files.insert(k.to_string(), v.as_str().unwrap_or("").to_string());
        }
        let asset_checksums: HashMap<String, String> =
            obj(field(&corpus, "assets")).iter().map(|(k, v)| (k.to_string(), v.as_str().unwrap_or("").to_string())).collect();
        let bundle = Arc::new(build_theme_bundle(ThemeBundleInput {
            theme_id: raw["themeId"].as_str().unwrap().into(),
            version: "real-data-parity".into(),
            text_files,
            asset_checksums,
            settings: field(&corpus, "settings").cloned().unwrap_or_else(|| Value::from(Obj::new())),
        }));
        let imported_files: Option<HashMap<String, String>> = raw["importedFiles"]
            .as_object()
            .map(|m| m.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or("").to_string())).collect());
        let runtime = Arc::new(ThemeRuntime {
            locale: bundle.locale.clone(),
            currency: "INR".into(),
            money_format: raw["moneyFormat"].as_str().map(String::from),
            asset_base: format!("/theme-assets/{theme}"),
            asset_sums: bundle.assets.clone(),
            asset_texts: bundle.assets.keys().filter_map(|f| bundle.asset_text(f).map(|t| (f.clone(), t))).collect(),
            imported_files,
            forms_available: Some(true),
            ..Default::default()
        });
        let mut prepared = None;
        let (mut pass, mut total) = (0, 0);
        let mut report = Vec::new();
        let mut current: Option<(String, Arc<PageRender>, Arc<DataCache>)> = None;
        // `LIQUID_TIME_REPEAT=n`: render each section n more times once its data is loaded and
        // add up the fastest time of each (engine speed on the real theme, docs Performance).
        let repeat: usize = std::env::var("LIQUID_TIME_REPEAT").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
        let (mut timed_us, mut timed_n) = (0.0f64, 0usize);
        let cases = raw["cases"].as_array().unwrap();
        // Pages in the order the corpus lists them: one transaction, cache and globals per page.
        let mut i = 0;
        while i < cases.len() {
            let page_path = cases[i]["path"].as_str().unwrap().to_string();
            let template = cases[i]["template"].as_str().unwrap().to_string();
            let req = PageRequest {
                store,
                theme,
                template: template.clone(),
                path: page_path.clone(),
                host: host.clone(),
                origin: format!("http://{host}"),
                market: None,
                listing: (template == "collection" || template == "search").then(|| listing_query("")),
                cart: None,
                customer_token: None,
                recommend: None,
                payment_types: payment_types.clone(),
            };
            if prepared.is_none() {
                prepared = Some(prepare(&client, &req).await.expect("prepare"));
            }
            let base = build(&client, &req, prepared.as_ref().unwrap()).await.expect("page data");
            let tx = Tx::begin(&client, store, None).await.expect("tx");
            let cache = Arc::new(DataCache::new(collection_list(&tx).await.expect("collections"), None));
            let render = page_render(&tx, &cache, &bundle, &base, runtime.clone(), &template, &page_path).await;
            current = Some((page_path.clone(), render.clone(), cache.clone()));
            let fill = CacheFill { cache: &cache, tx: &tx };
            while i < cases.len() && cases[i]["path"].as_str() == Some(&page_path) {
                let c = &cases[i];
                let id = c["id"].as_str().unwrap_or("").to_string();
                let input = &corpus_case(&corpus, i);
                let (want, got) = if c["kind"] == "cards" {
                    let handles: Vec<String> = c["input"]["handles"]
                        .as_array()
                        .map(|a| a.iter().filter_map(|h| h.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    let no_sections: Vec<ThemeCardSection> = Vec::new();
                    let out = render.render_theme_cards(&handles, &no_sections, &fill).await;
                    let got = match out {
                        Some((head, cards)) => serde_json::json!({ "head": head, "cards": cards }),
                        None => serde_json::Value::Null,
                    };
                    (c["expected"].to_string(), got.to_string())
                } else {
                    let s = section_of(field(input, "input").unwrap_or(&Value::Null));
                    let out = render.render_section_complete(&s, &fill).await;
                    if repeat > 0 && !out.trace.failed {
                        let mut best = f64::MAX;
                        for _ in 0..repeat {
                            let t = std::time::Instant::now();
                            let again = render.render_section_complete(&s, &fill).await;
                            best = best.min(t.elapsed().as_secs_f64() * 1e6);
                            assert_eq!(again.html, out.html, "a repeated render printed something else");
                        }
                        timed_us += best;
                        timed_n += 1;
                    }
                    (c["expected"].as_str().unwrap_or("").to_string(), out.html)
                };
                total += 1;
                if want == got {
                    pass += 1;
                } else {
                    let d = first_diff(&want, &got);
                    println!("✗ {id}: {d}");
                    report.push(serde_json::json!({ "id": id, "diff": d }));
                }
                i += 1;
            }
            tx.end().await;
        }
        drop(current);
        println!("PARITY real: {pass}/{total} pass");
        if repeat > 0 {
            println!("TIME real: {timed_n} sections, sum of best renders {timed_us:.0} us (best of {repeat})");
        }
        let _ = std::fs::write(format!("{dir}/real.report.json"), serde_json::to_string_pretty(&report).unwrap());
        assert_eq!(pass, total, "real-data parity");
    });
}

fn corpus_case(corpus: &Value, i: usize) -> Value {
    match field(corpus, "cases") {
        Some(Value::Array(a)) => a.get(i).cloned().unwrap_or_default(),
        _ => Value::Null,
    }
}
