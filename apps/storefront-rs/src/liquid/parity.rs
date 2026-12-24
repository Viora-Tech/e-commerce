//! Parity runner: renders a corpus written by `tools/liquid_parity/render.ts` with this engine
//! and diffs it against the TypeScript engine's output.
//!
//!   LIQUID_PARITY_DIR=<out dir> cargo test --release liquid::parity -- --nocapture
//!
//! For every `<name>.cases.json` + `<name>.expected.json` in the directory it prints pass counts,
//! splits failures into "reached a stub" (not ported yet) and "no stub" (an engine bug), and
//! writes `<name>.report.json` with each failure's first difference. Skips when the variable is
//! unset, so plain `cargo test` stays offline.

use super::engine::{Engine, PartialSource};
use super::json::parse_json;
use super::value::{Obj, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

fn obj_of(v: Option<&Value>) -> Obj {
    match v {
        Some(Value::Object(o)) => o.as_ref().clone(),
        _ => Obj::new(),
    }
}

fn map_of(v: Option<&Value>) -> HashMap<String, String> {
    obj_of(v).iter().map(|(k, v)| (k.to_string(), v.as_str().unwrap_or("").to_string())).collect()
}

fn get<'a>(v: &'a Value, key: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) => o.get(key),
        _ => None,
    }
}

fn merge(a: Obj, b: Obj) -> Obj {
    let mut out = a;
    for (k, v) in b.iter() {
        out.insert(k.clone(), v.clone());
    }
    out
}

/// Where two strings first differ, with a little context from each side.
fn first_diff(a: &str, b: &str) -> String {
    let (ac, bc): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let i = ac.iter().zip(bc.iter()).take_while(|(x, y)| x == y).count();
    let from = i.saturating_sub(40);
    let ts: String = ac[from..(i + 60).min(ac.len())].iter().collect();
    let rs: String = bc[from..(i + 60).min(bc.len())].iter().collect();
    format!("at char {i}: ts={ts:?} rs={rs:?}")
}

/// `fakeRuntime` in render.ts: the fixed `_rt` both sides render with.
fn fake_runtime(corpus: &Value) -> Arc<super::runtime::ThemeRuntime> {
    Arc::new(super::runtime::ThemeRuntime {
        locale: get(corpus, "locale").cloned().unwrap_or_else(|| Value::from(Obj::new())),
        currency: "INR".into(),
        money_format: Some("₹{{amount}}".into()),
        asset_url_fn: Some(Arc::new(|file: &str| format!("/assets/{file}"))),
        ..Default::default()
    })
}

pub struct Summary {
    pub total: usize,
    pub pass: usize,
    pub fail_stub: usize,
    pub fail_core: usize,
}

pub fn run_corpus(cases_path: &str, expected_path: &str) -> (Summary, Vec<Value>) {
    let corpus = parse_json(&std::fs::read_to_string(cases_path).expect("cases")).expect("cases json");
    let expected = parse_json(&std::fs::read_to_string(expected_path).expect("expected")).expect("expected json");
    let base_partials = map_of(get(&corpus, "partials"));
    let globals = obj_of(get(&corpus, "globals"));
    let runtime = fake_runtime(&corpus);
    let mut engines: HashMap<String, Engine> = HashMap::new();
    let mut by_id: BTreeMap<String, Value> = BTreeMap::new();
    if let Value::Array(items) = &expected {
        for e in items.iter() {
            if let Some(Value::Str(id)) = get(e, "id") {
                by_id.insert(id.to_string(), e.clone());
            }
        }
    }
    let mut s = Summary { total: 0, pass: 0, fail_stub: 0, fail_core: 0 };
    let mut failures = Vec::new();
    let Some(Value::Array(cases)) = get(&corpus, "cases") else { return (s, failures) };
    for c in cases.iter() {
        let id = get(c, "id").and_then(|v| v.as_str()).unwrap_or("?").to_string();
        let template = get(c, "template").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let extra = map_of(get(c, "partials"));
        let key = format!("{:?}", { let mut k: Vec<_> = extra.iter().collect(); k.sort(); k });
        let engine = engines.entry(key).or_insert_with(|| {
            let mut all = base_partials.clone();
            all.extend(extra.clone());
            Engine::theme(Some(Arc::new(all) as Arc<dyn PartialSource>))
        });
        let env = obj_of(Some(&super::drops::image::revive_media(&Value::from(obj_of(get(c, "env"))))));
        let g = super::drops::image::revive_media(&Value::from(merge(globals.clone(), obj_of(get(c, "globals")))));
        let got = engine.parse(&template).and_then(|t| engine.render_with(&t, env, g, Some(runtime.clone() as Arc<dyn std::any::Any + Send + Sync>)));
        let exp = by_id.get(&id);
        let exp_ok = exp.and_then(|e| get(e, "ok")).map_or(false, |v| matches!(v, Value::Bool(true)));
        let exp_html = exp.and_then(|e| get(e, "html")).and_then(|v| v.as_str()).unwrap_or("").to_string();
        let exp_err = exp.and_then(|e| get(e, "error")).and_then(|v| v.as_str()).unwrap_or("").to_string();
        s.total += 1;
        let (pass, detail, stubs) = match (&got, exp_ok) {
            (Ok(r), true) if r.html == exp_html => (true, String::new(), Vec::new()),
            (Ok(r), true) => (false, first_diff(&exp_html, &r.html), r.stub_hits.iter().cloned().collect()),
            (Err(_), false) => (true, String::new(), Vec::new()),
            (Ok(r), false) => (false, format!("ts error {exp_err:?}, rust rendered"), r.stub_hits.iter().cloned().collect()),
            (Err(e), true) => (false, format!("rust error {e}"), Vec::new()),
        };
        if pass {
            s.pass += 1;
            continue;
        }
        if stubs.is_empty() {
            s.fail_core += 1;
        } else {
            s.fail_stub += 1;
        }
        let mut f = Obj::new();
        f.insert("id", Value::from(id));
        f.insert("detail", Value::from(detail));
        f.insert("stubs", Value::from(stubs.into_iter().map(Value::from).collect::<Vec<_>>()));
        failures.push(Value::from(f));
    }
    (s, failures)
}

#[test]
fn parity() {
    let Ok(dir) = std::env::var("LIQUID_PARITY_DIR") else {
        eprintln!("LIQUID_PARITY_DIR not set: parity skipped");
        return;
    };
    let mut names: Vec<String> = std::fs::read_dir(&dir)
        .expect("dir")
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(".cases.json").map(|s| s.to_string()))
        .collect();
    names.sort();
    for name in names {
        let (s, failures) = run_corpus(&format!("{dir}/{name}.cases.json"), &format!("{dir}/{name}.expected.json"));
        println!(
            "PARITY {name}: {}/{} pass; fail {} (reached a stub: {}, no stub: {})",
            s.pass,
            s.total,
            s.fail_stub + s.fail_core,
            s.fail_stub,
            s.fail_core
        );
        for f in failures.iter().take(400) {
            let stubs = match get(f, "stubs") { Some(Value::Array(a)) => a.iter().map(super::value::stringify).collect::<Vec<_>>().join(","), _ => String::new() };
            println!(
                "  FAIL {} [{}] {}",
                get(f, "id").and_then(|v| v.as_str()).unwrap_or(""),
                stubs,
                get(f, "detail").and_then(|v| v.as_str()).unwrap_or("")
            );
        }
        let report = super::json::stringify_json(&Value::from(failures), &Default::default()).unwrap_or_default();
        let _ = std::fs::write(format!("{dir}/{name}.report.json"), report);
    }
}
