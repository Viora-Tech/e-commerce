//! Parity for the structural theme pieces against the real TS section path
//! (`tools/liquid_parity/structural.ts` writes `structural.theme.json`):
//!
//!   LIQUID_PARITY_DIR=<out> cargo test --release structural -- --nocapture
//!
//! Skips when the variable is unset or the file is missing.

use super::bundle::{build_theme_bundle, ThemeBundleInput};
use super::render::{liquid_placement, shopify_section_id, BlockInput, NoSettingValues, PageRender, SectionInput};
use super::schema::{field, field_str};
use crate::liquid::json::{parse_json, stringify_json};
use crate::liquid::runtime::ThemeRuntime;
use crate::liquid::value::*;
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

fn map_json(m: &IndexMap<String, String>) -> Value {
    let mut o = Obj::new();
    for (k, v) in m {
        o.insert(k.as_str(), Value::from(v.as_str()));
    }
    Value::from(o)
}

fn json(v: &Value) -> String {
    stringify_json(v, &Default::default()).unwrap_or_default()
}

#[test]
fn structural() {
    let Ok(dir) = std::env::var("LIQUID_PARITY_DIR") else { return };
    let Ok(text) = std::fs::read_to_string(format!("{dir}/structural.theme.json")) else { return };
    let corpus = parse_json(&text).expect("structural json");
    let mut files = IndexMap::new();
    for (k, v) in obj(field(&corpus, "files")).iter() {
        files.insert(k.to_string(), v.as_str().unwrap_or("").to_string());
    }
    let bundle = Arc::new(build_theme_bundle(ThemeBundleInput {
        theme_id: "structural-test".into(),
        version: "1".into(),
        text_files: files,
        asset_checksums: HashMap::new(),
        settings: field(&corpus, "settings").cloned().unwrap_or_default(),
    }));
    let globals = obj(field(&corpus, "globals"));
    let Some(Value::Array(cases)) = field(&corpus, "cases") else { panic!("no cases") };
    let (mut pass, mut total) = (0, 0);
    for c in cases.iter() {
        let id = field_str(c, "id").unwrap_or("?");
        let rt = field(c, "runtime").cloned().unwrap_or_default();
        let runtime = ThemeRuntime {
            locale: Value::from(Obj::new()),
            currency: "INR".into(),
            money_format: Some("₹{{amount}}".into()),
            posted_form: field_str(&rt, "postedForm").map(str::to_string),
            forms_available: match field(&rt, "formsAvailable") {
                Some(Value::Bool(b)) => Some(*b),
                _ => None,
            },
            ..Default::default()
        };
        let mut page = PageRender::new(
            bundle.clone(),
            globals.clone(),
            Some(Arc::new(runtime) as Arc<dyn std::any::Any + Send + Sync>),
            Arc::new(NoSettingValues),
        );
        page.design_mode = matches!(field(&rt, "designMode"), Some(Value::Bool(true)));
        page.reviews_ready = matches!(field(&rt, "reviews"), Some(Value::Bool(true)));
        let page = Arc::new(page);
        let input = field(c, "input").cloned().unwrap_or_default();
        let expected = field(c, "expected").cloned().unwrap_or_default();
        let (got, want) = match field_str(c, "kind").unwrap_or("") {
            "section" => (page.render_section(&section_of(&input)), stringify(&expected)),
            "layout" => {
                let p = page.render_layout();
                let mut o = Obj::new();
                o.insert("head", Value::from(p.head));
                o.insert("htmlAttrs", map_json(&p.html_attrs));
                o.insert("bodyAttrs", map_json(&p.body_attrs));
                o.insert("beforeHeader", Value::from(p.before_header));
                o.insert(
                    "headerWrapper",
                    match p.header_wrapper {
                        Some((tag, attrs)) => {
                            let mut w = Obj::new();
                            w.insert("tag", Value::from(tag));
                            w.insert("attrs", map_json(&attrs));
                            Value::from(w)
                        }
                        None => Value::Null,
                    },
                );
                o.insert("afterFooter", Value::from(p.after_footer));
                o.insert("mainAttrs", map_json(&p.main_attrs));
                o.insert("fonts", Value::from(p.fonts.into_iter().map(|f| f.value()).collect::<Vec<_>>()));
                o.insert("favicon", p.favicon.map(Value::from).unwrap_or(Value::Null));
                (json(&Value::from(o)), json(&expected))
            }
            "placement" => {
                let props = field(&input, "props").cloned().unwrap_or_default();
                let loc = field_str(&input, "location").unwrap_or("template");
                let index = field(&input, "index").map(to_number).unwrap_or(0.0) as usize;
                let placed = liquid_placement(&bundle, &props, loc, index);
                let html = page.render_section(&placed);
                let want_placed = field(&expected, "placed").cloned().unwrap_or_default();
                let want_html = field_str(&expected, "html").unwrap_or("").to_string();
                let mut ok = placed.id == field_str(&want_placed, "id").unwrap_or("")
                    && json(&Value::from(placed.settings.clone())) == json(field(&want_placed, "settings").unwrap_or(&Value::Null));
                let want_blocks = blocks_of(field(&want_placed, "blocks"));
                ok &= want_blocks.len() == placed.blocks.len()
                    && want_blocks.iter().zip(&placed.blocks).all(|(a, b)| a.id == b.id && a.kind == b.kind && a.is_static == b.is_static);
                (format!("{ok}|{html}"), format!("true|{want_html}"))
            }
            _ => {
                let keys: Vec<String> = match field(&input, "keys") {
                    Some(Value::Array(a)) => a.iter().map(stringify).collect(),
                    _ => Vec::new(),
                };
                let mut out = Vec::new();
                if let Some(Value::Array(locs)) = field(&input, "locations") {
                    for l in locs.iter() {
                        for k in &keys {
                            out.push(Value::from(shopify_section_id(k, &stringify(l))));
                        }
                    }
                }
                (json(&Value::from(out)), json(&expected))
            }
        };
        total += 1;
        if got == want {
            pass += 1;
        } else {
            let i = got.chars().zip(want.chars()).take_while(|(a, b)| a == b).count();
            let from = i.saturating_sub(60);
            let g: String = got.chars().skip(from).take(160).collect();
            let w: String = want.chars().skip(from).take(160).collect();
            println!("  FAIL {id} at char {i}:\n    ts={w:?}\n    rs={g:?}");
        }
    }
    println!("PARITY structural: {pass}/{total} pass");
    assert_eq!(pass, total, "structural parity");
}
